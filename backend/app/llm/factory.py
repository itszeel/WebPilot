from __future__ import annotations

from typing import Any, TypeVar

from langchain_google_genai import ChatGoogleGenerativeAI
from pydantic import BaseModel

from app.config import AppSettings

T = TypeVar("T", bound=BaseModel)


class LLMClientFactory:
    """Builds LangChain structured-output runnables from centralized AppSettings."""

    def __init__(self, settings: AppSettings) -> None:
        self._settings = settings

    def structured_model(self, schema: type[T]) -> Any:
        provider = self._settings.llm.provider
        if provider != "google_genai":
            raise ValueError(f"Unsupported LLM provider in config.json: {provider}")

        api_key = self._settings.env.google_api_key.strip()
        if not api_key or api_key == "your_gemini_api_key_here":
            raise RuntimeError("GOOGLE_API_KEY is required when LLM healing or mapping is invoked")

        chat = ChatGoogleGenerativeAI(
            model=self._settings.llm.model,
            google_api_key=api_key,
            temperature=self._settings.llm.temperature,
            timeout=self._settings.llm.request_timeout_sec,
            max_retries=self._settings.llm.max_llm_retries,
        )
        return chat.with_structured_output(schema, method="json_schema", include_raw=True)


def extract_tokens_used(raw_message: Any) -> int:
    """Safely extract total tokens from LangChain AIMessage usage_metadata."""
    if raw_message is None:
        return 0
    usage = getattr(raw_message, "usage_metadata", None)
    if isinstance(usage, dict):
        total = usage.get("total_tokens")
        if isinstance(total, int):
            return total
        return int(usage.get("input_tokens", 0)) + int(usage.get("output_tokens", 0))
    return 0
