from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Literal

from app.schemas.repair import LocatorSpec


@dataclass
class ResumeDecision:
    action: Literal["retry_step", "mark_step_complete", "abort"]
    override_locator: LocatorSpec | None = None


class CircuitBreaker:
    """Tracks per-step AI repair attempts and per-run failure counts against config limits."""

    def __init__(self, max_step_repairs: int, max_run_failures: int) -> None:
        self.max_step_repairs = max_step_repairs
        self.max_run_failures = max_run_failures
        self.run_failures = 0
        self._step_repairs: dict[int, int] = {}

    def can_attempt_repair(self, step_id: int) -> bool:
        return (
            self._step_repairs.get(step_id, 0) < self.max_step_repairs
            and self.run_failures < self.max_run_failures
        )

    def record_repair_attempt(self, step_id: int) -> None:
        self._step_repairs[step_id] = self._step_repairs.get(step_id, 0) + 1

    def record_failure(self) -> bool:
        """Increment total run failures. Returns True if circuit breaker has tripped."""
        self.run_failures += 1
        return self.run_failures >= self.max_run_failures


class HumanTakeoverRegistry:
    """Coordinates WAITING_HUMAN pauses and resume decisions across async runs."""

    def __init__(self) -> None:
        self._events: dict[int, asyncio.Event] = {}
        self._decisions: dict[int, ResumeDecision] = {}

    def register_waiter(self, run_id: int) -> asyncio.Event:
        event = asyncio.Event()
        self._events[run_id] = event
        self._decisions.pop(run_id, None)
        return event

    def resolve_waiter(self, run_id: int, decision: ResumeDecision) -> bool:
        event = self._events.get(run_id)
        if event is None:
            return False
        self._decisions[run_id] = decision
        event.set()
        return True

    async def wait_for_decision(self, run_id: int) -> ResumeDecision:
        event = self._events[run_id]
        await event.wait()
        self._events.pop(run_id, None)
        return self._decisions.pop(run_id, ResumeDecision(action="abort"))

    def clear(self, run_id: int) -> None:
        self._events.pop(run_id, None)
        self._decisions.pop(run_id, None)
