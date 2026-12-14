from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.autofill.fuzzy_matcher import fuzzy_match_fields
from app.config import AppSettings
from app.db.models import FieldMappingCache
from app.llm.factory import extract_tokens_used
from app.schemas.autofill import FieldMappingBatch, FormFieldIn, MappedFieldOut

_MAPPER_SYSTEM_PROMPT = (
    "You map web form fields to keys from a user profile schema. "
    "Never invent values. Return the best matching profile_key for each field_id, "
    "or null if no profile key matches."
)


def _infer_type_hint(value: Any) -> str:
    text = str(value).strip()
    if re.match(r"^\d{4}-\d{2}-\d{2}$", text) or re.match(r"^\d{1,2}/\d{1,2}/\d{4}$", text):
        return "date"
    if "@" in text and "." in text:
        return "email"
    if text.replace(".", "", 1).isdigit():
        return "number"
    return "string"


def _format_date_if_needed(raw_val: str, date_format: str | None, input_type: str) -> str:
    if input_type != "date" and date_format != "YYYY-MM-DD":
        return raw_val
    for fmt in ("%Y-%m-%d", "%m/%d/%Y", "%d/%m/%Y", "%d-%m-%Y"):
        try:
            return datetime.strptime(raw_val.strip(), fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return raw_val


def _field_display_label(field: FormFieldIn) -> str:
    return field.label or field.aria_label or field.name or field.id or field.field_id


def _build_cache_key(
    profile_id: int,
    schema_hints: list[dict[str, str]],
    field: FormFieldIn,
    max_options: int,
) -> str:
    payload = {
        "profile_id": profile_id,
        "schema": sorted((s["key"], s["type"]) for s in schema_hints),
        "field": {
            "tag": field.tag,
            "input_type": field.input_type,
            "name": field.name,
            "id": field.id,
            "label": field.label,
            "placeholder": field.placeholder,
            "aria_label": field.aria_label,
            "section_heading": field.section_heading,
            "options": field.options[:max_options],
        },
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _resolve_mapped_field(
    field: FormFieldIn,
    profile_key: str | None,
    date_format: str | None,
    confidence: float,
    profile_data: dict[str, Any],
) -> MappedFieldOut:
    label = _field_display_label(field)
    if (
        profile_key
        and profile_key in profile_data
        and profile_data[profile_key] not in (None, "")
        and confidence >= 0.5
    ):
        raw_val = str(profile_data[profile_key])
        formatted = _format_date_if_needed(raw_val, date_format, field.input_type)
        return MappedFieldOut(
            field_id=field.field_id,
            label=label,
            source_key=profile_key,
            value=formatted,
            confidence=round(confidence, 2),
            method="ai",
        )
    return MappedFieldOut(
        field_id=field.field_id,
        label=label,
        source_key=None,
        value="",
        confidence=0.0,
        method="unmapped",
    )


class AutofillMapper:
    """Two-stage form mapper: local fuzzy first, then key-only LangChain fallback with cache."""

    def __init__(self, llm_factory: Any, settings: AppSettings) -> None:
        self._llm_factory = llm_factory
        self._settings = settings

    async def map_fields(
        self,
        fields: list[FormFieldIn],
        profile_data: dict[str, Any],
        *,
        db: AsyncSession | None = None,
        profile_id: int | None = None,
    ) -> tuple[list[MappedFieldOut], int]:
        non_file_fields = [f for f in fields if f.input_type != "file"]
        matched, unmapped = fuzzy_match_fields(
            fields=non_file_fields,
            profile_data=profile_data,
            threshold=self._settings.autofill.fuzzy_match_threshold,
        )
        results_by_id: dict[str, MappedFieldOut] = {m.field_id: m for m in matched}

        for field in fields:
            if field.input_type == "file":
                results_by_id[field.field_id] = MappedFieldOut(
                    field_id=field.field_id,
                    label=_field_display_label(field),
                    source_key=None,
                    value="",
                    confidence=0.0,
                    method="unmapped",
                )

        if not unmapped:
            return [results_by_id[f.field_id] for f in fields], 0

        schema_hints = [
            {
                "key": key,
                "type": _infer_type_hint(val),
                **({"sample": str(val)} if self._settings.autofill.send_raw_pii_to_llm else {}),
            }
            for key, val in profile_data.items()
            if not key.startswith("_") and val not in (None, "")
        ]
        max_opts = self._settings.autofill.max_select_options_sent

        cache_keys: dict[str, str] = {}
        cached_rows: dict[str, FieldMappingCache] = {}
        if db is not None and profile_id is not None:
            for field in unmapped:
                cache_keys[field.field_id] = _build_cache_key(
                    profile_id, schema_hints, field, max_opts
                )
            unique_keys = list(set(cache_keys.values()))
            if unique_keys:
                rows = (
                    await db.scalars(
                        select(FieldMappingCache).where(
                            FieldMappingCache.cache_key.in_(unique_keys)
                        )
                    )
                ).all()
                cached_rows = {row.cache_key: row for row in rows}

        uncached: list[FormFieldIn] = []
        for field in unmapped:
            ckey = cache_keys.get(field.field_id)
            cached = cached_rows.get(ckey) if ckey else None
            if cached is not None:
                results_by_id[field.field_id] = _resolve_mapped_field(
                    field,
                    cached.profile_key,
                    cached.date_format,
                    cached.confidence,
                    profile_data,
                )
            else:
                uncached.append(field)

        if not uncached:
            return [results_by_id[f.field_id] for f in fields], 0

        compact_fields = [
            {
                "field_id": f.field_id,
                "tag": f.tag,
                "input_type": f.input_type,
                "name": f.name,
                "label": f.label,
                "placeholder": f.placeholder,
                "aria_label": f.aria_label,
                "section_heading": f.section_heading,
                "options": f.options[:max_opts],
            }
            for f in uncached
        ]

        runnable = self._llm_factory.structured_model(FieldMappingBatch)
        res = await runnable.ainvoke(
            [
                SystemMessage(content=_MAPPER_SYSTEM_PROMPT),
                HumanMessage(
                    content=json.dumps(
                        {"profile_schema": schema_hints, "unmapped_fields": compact_fields}
                    )
                ),
            ]
        )
        tokens_used = extract_tokens_used(res.get("raw"))
        batch: FieldMappingBatch | None = res.get("parsed")
        ai_by_id = {m.field_id: m for m in (batch.mappings if batch else [])}

        seen_new_keys: set[str] = set()
        for field in uncached:
            ai_choice = ai_by_id.get(field.field_id)
            p_key = ai_choice.profile_key if ai_choice else None
            d_fmt = ai_choice.date_format if ai_choice else None
            conf = float(ai_choice.confidence) if ai_choice else 0.0

            results_by_id[field.field_id] = _resolve_mapped_field(
                field, p_key, d_fmt, conf, profile_data
            )

            if db is not None and profile_id is not None:
                ckey = cache_keys[field.field_id]
                if ckey not in cached_rows and ckey not in seen_new_keys:
                    seen_new_keys.add(ckey)
                    db.add(
                        FieldMappingCache(
                            profile_id=profile_id,
                            cache_key=ckey,
                            profile_key=p_key if p_key in profile_data else None,
                            date_format=d_fmt,
                            confidence=conf,
                        )
                    )

        if db is not None and seen_new_keys:
            await db.commit()

        ordered = [results_by_id[f.field_id] for f in fields]
        return ordered, tokens_used
