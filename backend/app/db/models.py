from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.session import Base


def _utcnow() -> datetime:
    return datetime.now(UTC)


class Profile(Base):
    __tablename__ = "profiles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    source_type: Mapped[str] = mapped_column(String(20), nullable=False)
    raw_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    structured_data: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )


class Secret(Base):
    __tablename__ = "secrets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    encrypted_value: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow
    )


class Workflow(Base):
    __tablename__ = "workflows"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    target_url: Mapped[str] = mapped_column(String(500), nullable=False)
    session_name: Mapped[str] = mapped_column(String(120), default="default", nullable=False)
    headless: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    schedule_cron: Mapped[str | None] = mapped_column(String(100), nullable=True)
    schedule_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    max_step_repairs: Mapped[int | None] = mapped_column(Integer, nullable=True)
    max_run_failures: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    steps: Mapped[list[WorkflowStep]] = relationship(
        back_populates="workflow",
        cascade="all, delete-orphan",
        order_by="WorkflowStep.step_order",
    )
    runs: Mapped[list[WorkflowRun]] = relationship(
        back_populates="workflow",
        cascade="all, delete-orphan",
    )


class WorkflowStep(Base):
    __tablename__ = "workflow_steps"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    workflow_id: Mapped[int] = mapped_column(
        ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False
    )
    step_order: Mapped[int] = mapped_column(Integer, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    action_type: Mapped[str] = mapped_column(String(50), nullable=False)
    locator_chain: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    healed_pre_actions: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON, nullable=True)
    healed_locator: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    input_template: Mapped[str | None] = mapped_column(Text, nullable=True)
    mask_in_logs: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    timeout_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)

    workflow: Mapped[Workflow] = relationship(back_populates="steps")


class WorkflowRun(Base):
    __tablename__ = "workflow_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    workflow_id: Mapped[int] = mapped_column(
        ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False
    )
    profile_id: Mapped[int | None] = mapped_column(
        ForeignKey("profiles.id", ondelete="SET NULL"), nullable=True
    )
    trigger_type: Mapped[str] = mapped_column(String(20), default="manual", nullable=False)
    status: Mapped[str] = mapped_column(String(30), default="PENDING", nullable=False)
    current_step_order: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    failure_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    tokens_used: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    extracted_output: Mapped[Any] = mapped_column(JSON, nullable=True)
    human_prompt: Mapped[str | None] = mapped_column(Text, nullable=True)
    target_url_override: Mapped[str | None] = mapped_column(String(500), nullable=True)

    workflow: Mapped[Workflow] = relationship(back_populates="runs")
    step_executions: Mapped[list[StepExecution]] = relationship(
        back_populates="run", cascade="all, delete-orphan", order_by="StepExecution.id"
    )
    repair_events: Mapped[list[RepairEvent]] = relationship(
        back_populates="run", cascade="all, delete-orphan", order_by="RepairEvent.id"
    )


class StepExecution(Base):
    __tablename__ = "step_executions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[int] = mapped_column(
        ForeignKey("workflow_runs.id", ondelete="CASCADE"), nullable=False
    )
    step_id: Mapped[int] = mapped_column(
        ForeignKey("workflow_steps.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    used_locator: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    screenshot_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    run: Mapped[WorkflowRun] = relationship(back_populates="step_executions")


class RepairEvent(Base):
    __tablename__ = "repair_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[int] = mapped_column(
        ForeignKey("workflow_runs.id", ondelete="CASCADE"), nullable=False
    )
    step_execution_id: Mapped[int] = mapped_column(
        ForeignKey("step_executions.id", ondelete="CASCADE"), nullable=False
    )
    step_id: Mapped[int] = mapped_column(
        ForeignKey("workflow_steps.id", ondelete="CASCADE"), nullable=False
    )
    repair_source: Mapped[str] = mapped_column(String(30), nullable=False)
    repair_type: Mapped[str] = mapped_column(String(60), nullable=False)
    old_locator: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    new_locator: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    dismiss_locator: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    pruned_aria_snapshot: Mapped[str] = mapped_column(Text, default="", nullable=False)
    screenshot_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    reasoning: Mapped[str] = mapped_column(Text, default="", nullable=False)
    confidence: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    tokens_used: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    run: Mapped[WorkflowRun] = relationship(back_populates="repair_events")


class AutofillLog(Base):
    __tablename__ = "autofill_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    profile_id: Mapped[int | None] = mapped_column(
        ForeignKey("profiles.id", ondelete="SET NULL"), nullable=True
    )
    page_url: Mapped[str] = mapped_column(String(500), nullable=False)
    page_title: Mapped[str] = mapped_column(String(300), default="", nullable=False)
    total_fields: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    fuzzy_matched_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    ai_matched_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    injected_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    tokens_used: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    field_mappings: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class FieldMappingCache(Base):
    """Persistent Stage-2 LLM mapping cache to avoid repeated token spend on re-inspect."""

    __tablename__ = "field_mapping_cache"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    profile_id: Mapped[int] = mapped_column(
        ForeignKey("profiles.id", ondelete="CASCADE"), index=True, nullable=False
    )
    cache_key: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    profile_key: Mapped[str | None] = mapped_column(String(200), nullable=True)
    date_format: Mapped[str | None] = mapped_column(String(40), nullable=True)
    confidence: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
