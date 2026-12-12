from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_cipher, get_db
from app.db.models import Secret
from app.schemas.api import SecretIn, SecretSummaryOut
from app.security.secrets import SecretCipher

router = APIRouter(prefix="/api/secrets", tags=["secrets"])


@router.get("", response_model=list[SecretSummaryOut])
async def list_secrets(db: AsyncSession = Depends(get_db)) -> list[Secret]:
    rows = (await db.scalars(select(Secret).order_by(Secret.name))).all()
    return list(rows)


@router.post("", response_model=SecretSummaryOut, status_code=status.HTTP_201_CREATED)
async def upsert_secret(
    payload: SecretIn,
    db: AsyncSession = Depends(get_db),
    cipher: SecretCipher = Depends(get_cipher),
) -> Secret:
    existing = await db.scalar(select(Secret).where(Secret.name == payload.name))
    encrypted = cipher.encrypt(payload.value)
    if existing is not None:
        existing.encrypted_value = encrypted
        await db.commit()
        await db.refresh(existing)
        return existing

    secret = Secret(name=payload.name, encrypted_value=encrypted)
    db.add(secret)
    await db.commit()
    await db.refresh(secret)
    return secret


@router.delete("/{secret_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_secret(secret_id: int, db: AsyncSession = Depends(get_db)) -> None:
    secret = await db.get(Secret, secret_id)
    if secret is None:
        raise HTTPException(status_code=404, detail="Secret not found")
    await db.delete(secret)
    await db.commit()
