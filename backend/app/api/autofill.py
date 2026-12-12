from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_db, get_llm_factory
from app.autofill.ai_mapper import AutofillMapper
from app.config import AppSettings
from app.db.models import AutofillLog, Profile
from app.llm.factory import LLMClientFactory
from app.schemas.api import AutofillLogIn, AutofillLogOut
from app.schemas.autofill import AutofillMapRequest, AutofillMapResponse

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

    mapper = AutofillMapper(llm_factory, settings)
    try:
        mapped, tokens_used = await mapper.map_fields(payload.fields, profile.structured_data or {})
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"LLM provider error: {exc}") from exc

    fuzzy_count = sum(1 for m in mapped if m.method == "fuzzy")
    ai_count = sum(1 for m in mapped if m.method == "ai")
    return AutofillMapResponse(
        profile_id=profile.id,
        mapped_fields=mapped,
        fuzzy_matched_count=fuzzy_count,
        ai_matched_count=ai_count,
        tokens_used=tokens_used,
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
