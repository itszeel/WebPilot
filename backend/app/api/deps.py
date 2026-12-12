from __future__ import annotations

from collections.abc import AsyncIterator

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.automation.circuit_breaker import HumanTakeoverRegistry
from app.config import AppSettings
from app.llm.factory import LLMClientFactory
from app.security.secrets import SecretCipher
from app.storage.artifacts import ArtifactStore


async def get_db(request: Request) -> AsyncIterator[AsyncSession]:
    async with request.app.state.session_factory() as session:
        yield session


def get_app_settings(request: Request) -> AppSettings:
    return request.app.state.settings


def get_cipher(request: Request) -> SecretCipher:
    return request.app.state.cipher


def get_artifacts(request: Request) -> ArtifactStore:
    return request.app.state.artifacts


def get_llm_factory(request: Request) -> LLMClientFactory:
    return request.app.state.llm_factory


def get_takeover_registry(request: Request) -> HumanTakeoverRegistry:
    return request.app.state.takeover_registry
