from __future__ import annotations

import json
import re
from datetime import datetime
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage

from app.autofill.fuzzy_matcher import fuzzy_match_fields
from app.config import AppSettings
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


class AutofillMapper:
    """Two-stage form mapper: local fuzzy first, then key-only LangChain fallback."""

    def __init__(self, llm_factory: Any, settings: AppSettings) -> None:
        self._llm_factory = llm_factory
        self._settings = settings

    async def map_fields(
        self, fields: list[FormFieldIn], profile_data: dict[str, Any]
    ) -> tuple[list[MappedFieldOut], int]:
        matched, unmapped = fuzzy_match_fields(
            fields=fields,
            profile_data=profile_data,
            threshold=self._settings.autofill.fuzzy_match_threshold,
        )
        if not unmapped:
            return matched, 0

        schema_hints = [
            {
                "key": key,
                "type": _infer_type_hint(val),
                **({"sample": str(val)} if self._settings.autofill.send_raw_pii_to_llm else {}),
            }
            for key, val in profile_data.items()
            if not key.startswith("_") and val not in (None, "")
        ]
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
                "options": f.options[: self._settings.autofill.max_select_options_sent],
            }
            for f in unmapped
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
        results_by_id = {m.field_id: m for m in matched}

        for field in unmapped:
            label = field.label or field.aria_label or field.name or field.id or field.field_id
            ai_choice = ai_by_id.get(field.field_id)
            if (
                ai_choice
                and ai_choice.profile_key
                and ai_choice.profile_key in profile_data
                and ai_choice.confidence >= 0.5
            ):
                raw_val = str(profile_data[ai_choice.profile_key])
                formatted = _format_date_if_needed(
                    raw_val, ai_choice.date_format, field.input_type
                )
                results_by_id[field.field_id] = MappedFieldOut(
                    field_id=field.field_id,
                    label=label,
                    source_key=ai_choice.profile_key,
                    value=formatted,
                    confidence=round(ai_choice.confidence, 2),
                    method="ai",
                )
            else:
                results_by_id[field.field_id] = MappedFieldOut(
                    field_id=field.field_id,
                    label=label,
                    source_key=None,
                    value="",
                    confidence=0.0,
                    method="unmapped",
                )

        ordered = [results_by_id[f.field_id] for f in fields]
        return ordered, tokens_used
