from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

LocatorStrategy = Literal["role", "label", "testid", "placeholder", "text", "css"]
RepairType = Literal[
    "replace_locator",
    "dismiss_modal_then_retry",
    "dismiss_modal_and_replace_locator",
    "cannot_repair",
]


class LocatorSpec(BaseModel):
    strategy: LocatorStrategy = Field(
        description="Playwright locator strategy: role, label, testid, placeholder, text, or css."
    )
    value: str = Field(description="Selector string or accessible name/label.")
    role: str | None = Field(
        default=None,
        description="ARIA role name (e.g. button, textbox, link) required when strategy is 'role'.",
    )


class RepairProposal(BaseModel):
    repair_type: RepairType = Field(
        description="Whether to replace the locator, dismiss a blocking modal, both, or give up."
    )
    dismiss_locator: LocatorSpec | None = Field(
        default=None,
        description="Locator for closing an unexpected blocking modal/dialog if present.",
    )
    replacement_locator: LocatorSpec | None = Field(
        default=None,
        description="Updated locator matching the intended target control in the ARIA snapshot.",
    )
    confidence: float = Field(ge=0.0, le=1.0, description="Confidence score between 0.0 and 1.0.")
    reasoning: str = Field(description="Brief diagnostic explanation of what changed on the page.")


class RepairResult(BaseModel):
    accepted: bool
    proposal: RepairProposal
    tokens_used: int = 0
    rejection_reason: str = ""
