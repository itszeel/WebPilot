from __future__ import annotations

import asyncio
import contextlib
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime

from croniter import croniter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db.models import Workflow, WorkflowRun

TriggerFn = Callable[[int, str], Awaitable[int]]


class WorkflowScheduler:
    """Lightweight async cron scheduler with active-run overlap protection."""

    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        trigger_fn: TriggerFn,
        poll_interval_sec: int = 15,
    ) -> None:
        self._session_factory = session_factory
        self._trigger_fn = trigger_fn
        self._poll_interval = max(2, poll_interval_sec)
        self._last_fired: dict[int, datetime] = {}
        self._task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()

    def start(self) -> None:
        if self._task is None:
            self._stop_event.clear()
            self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self._task is not None:
            self._stop_event.set()
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
            self._task = None

    async def _loop(self) -> None:
        while not self._stop_event.is_set():
            with contextlib.suppress(Exception):
                await self.tick()
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(self._stop_event.wait(), timeout=self._poll_interval)

    async def tick(self, now: datetime | None = None) -> list[int]:
        current = now or datetime.now(UTC)
        fired_runs: list[int] = []

        async with self._session_factory() as session:
            workflows = (
                await session.scalars(
                    select(Workflow).where(Workflow.schedule_enabled.is_(True))
                )
            ).all()

            for wf in workflows:
                if not wf.schedule_cron or not croniter.is_valid(wf.schedule_cron):
                    continue

                active = await session.scalar(
                    select(WorkflowRun.id).where(
                        WorkflowRun.workflow_id == wf.id,
                        WorkflowRun.status.in_(["PENDING", "RUNNING", "WAITING_HUMAN"]),
                    )
                )
                if active is not None:
                    continue

                baseline = self._last_fired.get(wf.id)
                if baseline is None:
                    last_run = await session.scalar(
                        select(WorkflowRun.started_at)
                        .where(WorkflowRun.workflow_id == wf.id)
                        .order_by(WorkflowRun.started_at.desc())
                    )
                    baseline = last_run or wf.created_at
                    if baseline.tzinfo is None:
                        baseline = baseline.replace(tzinfo=UTC)

                next_due = croniter(wf.schedule_cron, baseline).get_next(datetime)
                if next_due.tzinfo is None:
                    next_due = next_due.replace(tzinfo=UTC)

                if next_due <= current:
                    self._last_fired[wf.id] = current
                    run_id = await self._trigger_fn(wf.id, "scheduled")
                    fired_runs.append(run_id)

        return fired_runs
