from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_db, get_llm_factory
from app.autofill.doc_parser import parse_document
from app.db.models import FieldMappingCache, Profile
from app.llm.factory import LLMClientFactory
from app.schemas.api import ProfileIn, ProfileOut

router = APIRouter(prefix="/api/profiles", tags=["profiles"])


@router.get("", response_model=list[ProfileOut])
async def list_profiles(db: AsyncSession = Depends(get_db)) -> list[Profile]:
    rows = (await db.scalars(select(Profile).order_by(Profile.id.desc()))).all()
    return list(rows)


@router.post("", response_model=ProfileOut, status_code=status.HTTP_201_CREATED)
async def create_profile(payload: ProfileIn, db: AsyncSession = Depends(get_db)) -> Profile:
    profile = Profile(
        name=payload.name,
        source_type="json",
        raw_filename=None,
        structured_data=payload.structured_data,
    )
    db.add(profile)
    await db.commit()
    await db.refresh(profile)
    return profile


@router.post("/upload", response_model=ProfileOut, status_code=status.HTTP_201_CREATED)
async def upload_profile_document(
    file: UploadFile = File(...),
    name: str | None = Form(default=None),
    db: AsyncSession = Depends(get_db),
    llm_factory: LLMClientFactory = Depends(get_llm_factory),
) -> Profile:
    raw_bytes = await file.read()
    filename = file.filename or "upload.json"
    try:
        source_type, structured = await parse_document(filename, raw_bytes, llm_factory)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"LLM provider error: {exc}") from exc

    profile = Profile(
        name=(name or filename).strip(),
        source_type=source_type,
        raw_filename=filename,
        structured_data=structured,
    )
    db.add(profile)
    await db.commit()
    await db.refresh(profile)
    return profile


@router.patch("/{profile_id}", response_model=ProfileOut)
async def update_profile(
    profile_id: int, payload: ProfileIn, db: AsyncSession = Depends(get_db)
) -> Profile:
    profile = await db.get(Profile, profile_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Profile not found")
    profile.name = payload.name
    profile.structured_data = payload.structured_data
    await db.execute(delete(FieldMappingCache).where(FieldMappingCache.profile_id == profile_id))
    await db.commit()
    await db.refresh(profile)
    return profile


@router.delete("/{profile_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_profile(profile_id: int, db: AsyncSession = Depends(get_db)) -> None:
    profile = await db.get(Profile, profile_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Profile not found")
    await db.execute(delete(FieldMappingCache).where(FieldMappingCache.profile_id == profile_id))
    await db.delete(profile)
    await db.commit()
