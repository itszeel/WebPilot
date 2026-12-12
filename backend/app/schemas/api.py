from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from croniter import croniter
from pydantic import BaseModel, Field, field_validator

from app.schemas.repair import LocatorSpec


class WorkflowStepIn(BaseModel):
    step_order: int = Field(ge=1)
    name: str = Field(min_length=1, max_length=200)
    action_type: str
    locator_chain: list[LocatorSpec] = Field(default_factory=list)
    healed_pre_actions: list[LocatorSpec] | None = None
    healed_locator: LocatorSpec | None = None
    input_template: str | None = None
    mask_in_logs: bool = False
    timeout_ms: int | None = Field(default=None, ge=100)


class WorkflowIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    target_url: str = Field(min_length=1, max_length=500)
    session_name: str = "default"
    headless: bool | None = None
    schedule_cron: str | None = None
    schedule_enabled: bool = False
    max_step_repairs: int | None = Field(default=None, ge=0)
    max_run_failures: int | None = Field(default=None, ge=1)
    steps: list[WorkflowStepIn] = Field(default_factory=list)

    @field_validator("schedule_cron")
    @classmethod
    def validate_cron(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        if not croniter.is_valid(value.strip()):
            raise ValueError(f"Invalid cron expression: {value}")
        return value.strip()


class WorkflowStepOut(BaseModel):
    id: int
    step_order: int
    name: str
    action_type: str
    locator_chain: list[dict[str, Any]]
    healed_pre_actions: list[dict[str, Any]] | None = None
    healed_locator: dict[str, Any] | None = None
    input_template: str | None = None
    mask_in_logs: bool
    timeout_ms: int | None = None

    model_config = {"from_attributes": True}


class WorkflowOut(BaseModel):
    id: int
    name: str
    description: str
    target_url: str
    session_name: str
    headless: bool | None
    schedule_cron: str | None
    schedule_enabled: bool
    max_step_repairs: int | None
    max_run_failures: int | None
    created_at: datetime
    steps: list[WorkflowStepOut] = Field(default_factory=list)

    model_config = {"from_attributes": True}


class RunTriggerIn(BaseModel):
    profile_id: int | None = None
    target_url_override: str | None = None


class ScheduleToggleIn(BaseModel):
    schedule_enabled: bool
    schedule_cron: str | None = None

    @field_validator("schedule_cron")
    @classmethod
    def validate_cron(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        if not croniter.is_valid(value.strip()):
            raise ValueError(f"Invalid cron expression: {value}")
        return value.strip()


class ResumeRunIn(BaseModel):
    action: Literal["retry_step", "mark_step_complete", "abort"]
    override_locator: LocatorSpec | None = None


class StepExecutionOut(BaseModel):
    id: int
    run_id: int
    step_id: int
    status: str
    duration_ms: int
    used_locator: dict[str, Any] | None
    error_message: str | None
    screenshot_path: str | None
    created_at: datetime

    model_config = {"from_attributes": True}


class RepairEventOut(BaseModel):
    id: int
    run_id: int
    step_execution_id: int
    step_id: int
    repair_source: str
    repair_type: str
    old_locator: dict[str, Any] | None
    new_locator: dict[str, Any] | None
    dismiss_locator: dict[str, Any] | None
    pruned_aria_snapshot: str
    screenshot_path: str | None
    reasoning: str
    confidence: float
    tokens_used: int
    created_at: datetime

    model_config = {"from_attributes": True}


class WorkflowRunOut(BaseModel):
    id: int
    workflow_id: int
    profile_id: int | None
    trigger_type: str
    status: str
    current_step_order: int
    failure_count: int
    tokens_used: int
    started_at: datetime
    finished_at: datetime | None
    extracted_output: Any
    human_prompt: str | None
    target_url_override: str | None = None
    step_executions: list[StepExecutionOut] = Field(default_factory=list)
    repair_events: list[RepairEventOut] = Field(default_factory=list)

    model_config = {"from_attributes": True}


class ProfileIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    structured_data: dict[str, Any] = Field(default_factory=dict)


class ProfileOut(BaseModel):
    id: int
    name: str
    source_type: str
    raw_filename: str | None
    structured_data: dict[str, Any]
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class SecretIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    value: str = Field(min_length=1)


class SecretSummaryOut(BaseModel):
    id: int
    name: str
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class AutofillLogIn(BaseModel):
    profile_id: int | None = None
    page_url: str
    page_title: str = ""
    total_fields: int = 0
    fuzzy_matched_count: int = 0
    ai_matched_count: int = 0
    injected_count: int = 0
    tokens_used: int = 0
    field_mappings: list[dict[str, Any]] = Field(default_factory=list)


class AutofillLogOut(AutofillLogIn):
    id: int
    created_at: datetime

    model_config = {"from_attributes": True}
