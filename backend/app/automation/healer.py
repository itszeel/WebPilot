from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlparse

from app.config import AppSettings
from app.llm.factory import extract_tokens_used
from app.llm.prompts import build_repair_messages
from app.schemas.repair import LocatorSpec, RepairProposal, RepairResult

_URL_RE = re.compile(r"https?://[^\s'\"<>]+", re.IGNORECASE)


def is_origin_allowed(url: str, allowed_origins: list[str]) -> bool:
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return False
    for origin in allowed_origins:
        allowed = urlparse(origin)
        if (
            parsed.scheme == allowed.scheme
            and parsed.hostname == allowed.hostname
            and (allowed.port is None or parsed.port == allowed.port)
        ):
            return True
    return False


def _locator_contains_disallowed_target(spec: LocatorSpec | None, allowed_origins: list[str]) -> str:
    if spec is None:
        return ""
    val_lower = spec.value.lower()
    if "javascript:" in val_lower:
        return "Disallowed javascript: URI inside locator"
    for found_url in _URL_RE.findall(spec.value):
        if not is_origin_allowed(found_url, allowed_origins):
            return f"Locator references URL outside allowed_origins: {found_url}"
    return ""


class SelfHealer:
    """Invokes structured LangChain repair when deterministic Playwright steps fail."""

    def __init__(self, llm_factory: Any, settings: AppSettings) -> None:
        self._llm_factory = llm_factory
        self._settings = settings

    async def propose_repair(
        self,
        step_name: str,
        action_type: str,
        failed_locator: dict[str, Any],
        error_message: str,
        pruned_aria: str,
        page_url: str,
    ) -> RepairResult:
        runnable = self._llm_factory.structured_model(RepairProposal)
        messages = build_repair_messages(
            step_name=step_name,
            action_type=action_type,
            failed_locator=failed_locator,
            error_message=error_message,
            pruned_aria=pruned_aria,
            page_url=page_url,
        )
        response = await runnable.ainvoke(messages)
        tokens_used = extract_tokens_used(response.get("raw"))
        proposal: RepairProposal | None = response.get("parsed")

        if proposal is None:
            fallback = RepairProposal(
                repair_type="cannot_repair",
                confidence=0.0,
                reasoning="Structured output parsing returned None.",
            )
            return RepairResult(
                accepted=False,
                proposal=fallback,
                tokens_used=tokens_used,
                rejection_reason="Unparseable LLM response",
            )

        if proposal.repair_type == "cannot_repair":
            return RepairResult(
                accepted=False,
                proposal=proposal,
                tokens_used=tokens_used,
                rejection_reason="Model indicated cannot_repair",
            )

        if proposal.confidence < self._settings.self_healing.min_repair_confidence:
            return RepairResult(
                accepted=False,
                proposal=proposal,
                tokens_used=tokens_used,
                rejection_reason=(
                    f"Confidence {proposal.confidence:.2f} below threshold "
                    f"{self._settings.self_healing.min_repair_confidence:.2f}"
                ),
            )

        for loc in (proposal.dismiss_locator, proposal.replacement_locator):
            violation = _locator_contains_disallowed_target(
                loc, self._settings.automation.allowed_origins
            )
            if violation:
                return RepairResult(
                    accepted=False,
                    proposal=proposal,
                    tokens_used=tokens_used,
                    rejection_reason=violation,
                )

        return RepairResult(accepted=True, proposal=proposal, tokens_used=tokens_used)
