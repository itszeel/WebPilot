from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_app_settings, get_artifacts, get_db, get_takeover_registry
from app.automation.circuit_breaker import HumanTakeoverRegistry, ResumeDecision
from app.automation.healer import is_origin_allowed
from app.config import AppSettings
from app.db.models import Workflow, WorkflowRun, WorkflowStep
from app.schemas.api import (
    ResumeRunIn,
    RunTriggerIn,
    ScheduleToggleIn,
    WorkflowIn,
    WorkflowOut,
    WorkflowRunOut,
)
from app.storage.artifacts import ArtifactStore

router = APIRouter(prefix="/api/workflows", tags=["workflows"])


async def _load_workflow(db: AsyncSession, workflow_id: int) -> Workflow:
    wf = await db.scalar(
        select(Workflow).where(Workflow.id == workflow_id).options(selectinload(Workflow.steps))
    )
    if wf is None:
        raise HTTPException(status_code=404, detail="Workflow not found")
    return wf


def _build_steps(steps_in: list[Any]) -> list[WorkflowStep]:
    return [
        WorkflowStep(
            step_order=s.step_order,
            name=s.name,
            action_type=s.action_type,
            locator_chain=[loc.model_dump() for loc in s.locator_chain],
            healed_pre_actions=(
                [loc.model_dump() for loc in s.healed_pre_actions]
                if s.healed_pre_actions is not None
                else None
            ),
            healed_locator=s.healed_locator.model_dump() if s.healed_locator else None,
            input_template=s.input_template,
            mask_in_logs=s.mask_in_logs,
            timeout_ms=s.timeout_ms,
        )
        for s in steps_in
    ]


@router.get("", response_model=list[WorkflowOut])
async def list_workflows(db: AsyncSession = Depends(get_db)) -> list[Workflow]:
    rows = (
        await db.scalars(
            select(Workflow).options(selectinload(Workflow.steps)).order_by(Workflow.id.desc())
        )
    ).all()
    return list(rows)


@router.post("", response_model=WorkflowOut, status_code=status.HTTP_201_CREATED)
async def create_workflow(payload: WorkflowIn, db: AsyncSession = Depends(get_db)) -> Workflow:
    wf = Workflow(
        name=payload.name,
        description=payload.description,
        target_url=payload.target_url,
        session_name=payload.session_name,
        headless=payload.headless,
        schedule_cron=payload.schedule_cron,
        schedule_enabled=payload.schedule_enabled,
        max_step_repairs=payload.max_step_repairs,
        max_run_failures=payload.max_run_failures,
        steps=_build_steps(payload.steps),
    )
    db.add(wf)
    await db.commit()
    return await _load_workflow(db, wf.id)


@router.put("/{workflow_id}", response_model=WorkflowOut)
async def update_workflow(
    workflow_id: int, payload: WorkflowIn, db: AsyncSession = Depends(get_db)
) -> Workflow:
    wf = await _load_workflow(db, workflow_id)
    wf.name = payload.name
    wf.description = payload.description
    wf.target_url = payload.target_url
    wf.session_name = payload.session_name
    wf.headless = payload.headless
    wf.schedule_cron = payload.schedule_cron
    wf.schedule_enabled = payload.schedule_enabled
    wf.max_step_repairs = payload.max_step_repairs
    wf.max_run_failures = payload.max_run_failures

    existing_by_order = {s.step_order: s for s in wf.steps}
    incoming_orders = {s.step_order for s in payload.steps}
    wf.steps = [s for s in wf.steps if s.step_order in incoming_orders]

    for s in payload.steps:
        locs = [loc.model_dump() for loc in s.locator_chain]
        pre = (
            [loc.model_dump() for loc in s.healed_pre_actions]
            if s.healed_pre_actions is not None
            else None
        )
        healed = s.healed_locator.model_dump() if s.healed_locator else None
        if s.step_order in existing_by_order:
            row = existing_by_order[s.step_order]
            row.name = s.name
            row.action_type = s.action_type
            row.locator_chain = locs
            row.healed_pre_actions = pre
            row.healed_locator = healed
            row.input_template = s.input_template
            row.mask_in_logs = s.mask_in_logs
            row.timeout_ms = s.timeout_ms
        else:
            wf.steps.append(
                WorkflowStep(
                    step_order=s.step_order,
                    name=s.name,
                    action_type=s.action_type,
                    locator_chain=locs,
                    healed_pre_actions=pre,
                    healed_locator=healed,
                    input_template=s.input_template,
                    mask_in_logs=s.mask_in_logs,
                    timeout_ms=s.timeout_ms,
                )
            )
    await db.commit()
    return await _load_workflow(db, wf.id)


@router.patch("/{workflow_id}/schedule", response_model=WorkflowOut)
async def toggle_workflow_schedule(
    workflow_id: int, payload: ScheduleToggleIn, db: AsyncSession = Depends(get_db)
) -> Workflow:
    wf = await _load_workflow(db, workflow_id)
    wf.schedule_enabled = payload.schedule_enabled
    if payload.schedule_cron is not None:
        wf.schedule_cron = payload.schedule_cron
    await db.commit()
    return await _load_workflow(db, wf.id)


@router.post("/{workflow_id}/reset-cache", response_model=WorkflowOut)
async def reset_workflow_healed_cache(
    workflow_id: int, db: AsyncSession = Depends(get_db)
) -> Workflow:
    wf = await _load_workflow(db, workflow_id)
    for step in wf.steps:
        step.healed_locator = None
        step.healed_pre_actions = None
    await db.commit()
    return await _load_workflow(db, wf.id)


@router.delete("/{workflow_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_workflow(workflow_id: int, db: AsyncSession = Depends(get_db)) -> None:
    wf = await _load_workflow(db, workflow_id)
    await db.delete(wf)
    await db.commit()


@router.get("/runs", response_model=list[WorkflowRunOut])
async def list_runs(db: AsyncSession = Depends(get_db)) -> list[WorkflowRun]:
    rows = (
        await db.scalars(
            select(WorkflowRun)
            .options(
                selectinload(WorkflowRun.step_executions),
                selectinload(WorkflowRun.repair_events),
            )
            .order_by(WorkflowRun.id.desc())
            .limit(50)
        )
    ).all()
    return list(rows)


@router.post("/{workflow_id}/run", response_model=WorkflowRunOut, status_code=status.HTTP_201_CREATED)
async def trigger_workflow_run(
    workflow_id: int,
    request: Request,
    payload: RunTriggerIn | None = None,
    db: AsyncSession = Depends(get_db),
    settings: AppSettings = Depends(get_app_settings),
) -> WorkflowRun:
    await _load_workflow(db, workflow_id)
    profile_id = payload.profile_id if payload else None
    override = payload.target_url_override.strip() if payload and payload.target_url_override else None
    if override is not None and not is_origin_allowed(override, settings.automation.allowed_origins):
        raise HTTPException(
            status_code=422,
            detail=f"target_url_override outside allowed_origins: {override}",
        )
    run_id = await request.app.state.trigger_run(
        workflow_id=workflow_id,
        trigger_type="manual",
        profile_id=profile_id,
        target_url_override=override,
    )
    return await get_run_detail(run_id, db)


@router.get("/runs/{run_id}", response_model=WorkflowRunOut)
async def get_run_detail(run_id: int, db: AsyncSession = Depends(get_db)) -> WorkflowRun:
    run = await db.scalar(
        select(WorkflowRun)
        .where(WorkflowRun.id == run_id)
        .options(
            selectinload(WorkflowRun.step_executions),
            selectinload(WorkflowRun.repair_events),
        )
    )
    if run is None:
        raise HTTPException(status_code=404, detail="Workflow run not found")
    return run


@router.get("/runs/{run_id}/events")
async def stream_run_events(run_id: int, request: Request) -> StreamingResponse:
    queues: dict[int, list[asyncio.Queue[dict[str, Any]]]] = request.app.state.run_event_queues
    queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
    queues.setdefault(run_id, []).append(queue)

    async def _gen() -> AsyncIterator[str]:
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"data: {json.dumps(event)}\n\n"
                    if event.get("status") in {"COMPLETED", "FAILED", "ABORTED"}:
                        break
                except TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            subs = queues.get(run_id, [])
            if queue in subs:
                subs.remove(queue)

    return StreamingResponse(_gen(), media_type="text/event-stream")


@router.post("/runs/{run_id}/resume")
async def resume_paused_run(
    run_id: int,
    payload: ResumeRunIn,
    takeover: HumanTakeoverRegistry = Depends(get_takeover_registry),
) -> dict[str, Any]:
    ok = takeover.resolve_waiter(
        run_id,
        ResumeDecision(action=payload.action, override_locator=payload.override_locator),
    )
    if not ok:
        raise HTTPException(status_code=409, detail="Run is not waiting for human takeover")
    return {"run_id": run_id, "resumed": True, "action": payload.action}


@router.get("/runs/{run_id}/artifacts/{artifact_path:path}")
async def get_run_artifact(
    run_id: int,
    artifact_path: str,
    artifacts: ArtifactStore = Depends(get_artifacts),
) -> FileResponse:
    try:
        resolved = artifacts.resolve_run_artifact(run_id, artifact_path)
    except ValueError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    if not resolved.exists() or not resolved.is_file():
        raise HTTPException(status_code=404, detail="Artifact not found")
    return FileResponse(resolved)
