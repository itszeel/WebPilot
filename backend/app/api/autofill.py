from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_db, get_llm_factory
from app.autofill.ai_mapper import AutofillMapper
from app.autofill.fuzzy_matcher import fuzzy_match_fields
from app.config import AppSettings
from app.db.models import AutofillLog, Profile
from app.llm.factory import LLMClientFactory
from app.schemas.api import AutofillLogIn, AutofillLogOut
from app.schemas.autofill import AutofillMapRequest, AutofillMapResponse, MappedFieldOut

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/autofill", tags=["autofill"])


@router.post("/map", response_model=AutofillMapResponse)
async def map_form_fields(
    payload: AutofillMapRequest,
    db: AsyncSession = Depends(get_db),
    llm_factory: LLMClientFactory = Depends(get_llm_factory),
    settings: AppSettings = Depends(get_app_settings),
) -> AutofillMapResponse:
    profile = await db.get(Profile, payload.profile_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Profile not found")

    profile_data = profile.structured_data or {}
    mapper = AutofillMapper(llm_factory, settings)
    warning: str | None = None
    try:
        mapped, tokens_used = await mapper.map_fields(
            payload.fields, profile_data, db=db, profile_id=profile.id
        )
    except Exception as exc:  # noqa: BLE001 - Stage-2 LLM fallback must preserve Stage-1 fuzzy matches
        logger.warning("Stage-2 AI autofill unavailable, returning fuzzy matches: %s", exc)
        fuzzy_matched, unmapped = fuzzy_match_fields(
            payload.fields,
            profile_data,
            threshold=settings.autofill.fuzzy_match_threshold,
        )
        by_id = {m.field_id: m for m in fuzzy_matched}
        for field in unmapped:
            label = field.label or field.aria_label or field.name or field.id or field.field_id
            by_id[field.field_id] = MappedFieldOut(
                field_id=field.field_id,
                label=label,
                source_key=None,
                value="",
                confidence=0.0,
                method="unmapped",
            )
        mapped = [by_id[f.field_id] for f in payload.fields]
        tokens_used = 0
        warning = f"AI fallback unavailable ({exc}); showing local fuzzy matches only."

    fuzzy_count = sum(1 for m in mapped if m.method == "fuzzy")
    ai_count = sum(1 for m in mapped if m.method == "ai")
    return AutofillMapResponse(
        profile_id=profile.id,
        mapped_fields=mapped,
        fuzzy_matched_count=fuzzy_count,
        ai_matched_count=ai_count,
        tokens_used=tokens_used,
        warning=warning,
    )


@router.get("/logs", response_model=list[AutofillLogOut])
async def list_autofill_logs(db: AsyncSession = Depends(get_db)) -> list[AutofillLog]:
    rows = (await db.scalars(select(AutofillLog).order_by(AutofillLog.id.desc()).limit(50))).all()
    return list(rows)


@router.post("/logs", response_model=AutofillLogOut, status_code=status.HTTP_201_CREATED)
async def create_autofill_log(
    payload: AutofillLogIn, db: AsyncSession = Depends(get_db)
) -> AutofillLog:
    row = AutofillLog(
        profile_id=payload.profile_id,
        page_url=payload.page_url,
        page_title=payload.page_title,
        total_fields=payload.total_fields,
        fuzzy_matched_count=payload.fuzzy_matched_count,
        ai_matched_count=payload.ai_matched_count,
        injected_count=payload.injected_count,
        tokens_used=payload.tokens_used,
        field_mappings=payload.field_mappings,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return row
