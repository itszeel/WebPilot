from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from cryptography.fernet import InvalidToken
from playwright.async_api import Browser, BrowserContext, FrameLocator, Page
from playwright.async_api import Error as PlaywrightError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import selectinload

from app.automation.aria_pruner import prune_aria_snapshot
from app.automation.circuit_breaker import (
    CircuitBreaker,
    HumanTakeoverRegistry,
    ResumeDecision,
)
from app.automation.locators import ordered_locator_chain, resolve_playwright_locator
from app.config import AppSettings
from app.db.models import (
    Profile,
    RepairEvent,
    Secret,
    StepExecution,
    Workflow,
    WorkflowRun,
    WorkflowStep,
)
from app.schemas.repair import RepairProposal
from app.security.secrets import SecretCipher, mask_secrets
from app.storage.artifacts import ArtifactStore

_SECRET_PATTERN = re.compile(r"\{\{secret:([a-zA-Z0-9_.-]+)\}\}")
_PROFILE_PATTERN = re.compile(r"\{\{profile\.([a-zA-Z0-9_.-]+)(?:\|([^}]*))?\}\}")
logger = logging.getLogger(__name__)

EventCallback = Callable[[dict[str, Any]], Awaitable[None]]


class WorkflowRunner:
    """Executes deterministic-first Playwright workflows with self-healing and human takeover."""

    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        browser: Browser,
        settings: AppSettings,
        artifacts: ArtifactStore,
        healer: Any,
        cipher: SecretCipher,
        takeover_registry: HumanTakeoverRegistry,
    ) -> None:
        self._session_factory = session_factory
        self._browser = browser
        self._settings = settings
        self._artifacts = artifacts
        self._healer = healer
        self._cipher = cipher
        self._takeover = takeover_registry
        self._semaphore = asyncio.Semaphore(settings.automation.max_concurrent_runs)

    async def execute_run(
        self,
        run_id: int,
        event_callback: EventCallback | None = None,
    ) -> WorkflowRun:
        async with self._semaphore:
            return await self._run_inside_context(run_id, event_callback)

    async def _emit(
        self, callback: EventCallback | None, payload: dict[str, Any]
    ) -> None:
        if callback is not None:
            await callback(payload)

    async def _run_inside_context(
        self, run_id: int, event_callback: EventCallback | None
    ) -> WorkflowRun:
        async with self._session_factory() as session:
            run = await session.get(WorkflowRun, run_id)
            if run is None:
                raise ValueError(f"WorkflowRun {run_id} not found")
            workflow = await session.scalar(
                select(Workflow)
                .where(Workflow.id == run.workflow_id)
                .options(selectinload(Workflow.steps))
            )
            if workflow is None:
                raise ValueError(f"Workflow {run.workflow_id} not found")

            profile_data: dict[str, Any] = {}
            if run.profile_id is not None:
                profile = await session.get(Profile, run.profile_id)
                if profile is not None:
                    profile_data = profile.structured_data or {}

            referenced_secrets = {
                m.group(1)
                for st in workflow.steps
                if st.input_template
                for m in _SECRET_PATTERN.finditer(st.input_template)
            }
            secret_rows = (await session.scalars(select(Secret))).all()
            secrets_plain: dict[str, str] = {}
            for row in secret_rows:
                try:
                    secrets_plain[row.name] = self._cipher.decrypt(row.encrypted_value)
                except InvalidToken as exc:
                    if row.name in referenced_secrets:
                        raise RuntimeError(
                            f"Cannot decrypt secret '{row.name}'; check WEBPILOT_SECRET_KEY."
                        ) from exc
                    logger.warning("Skipping undecryptable secret '%s'", row.name)

            run.status = "RUNNING"
            run.started_at = datetime.now(UTC)
            await session.commit()
            await self._emit(event_callback, {"run_id": run_id, "status": "RUNNING"})

            max_repairs = (
                workflow.max_step_repairs
                if workflow.max_step_repairs is not None
                else self._settings.self_healing.max_step_repairs
            )
            max_failures = (
                workflow.max_run_failures
                if workflow.max_run_failures is not None
                else self._settings.self_healing.max_run_failures
            )
            breaker = CircuitBreaker(max_repairs, max_failures)

            session_path = self._artifacts.get_session_path(workflow.session_name)
            context_kwargs: dict[str, Any] = {"accept_downloads": True}
            if session_path.exists():
                context_kwargs["storage_state"] = str(session_path)

            context: BrowserContext = await self._browser.new_context(**context_kwargs)
            page: Page = await context.new_page()
            active_root: Page | FrameLocator = page
            extracted_items: list[Any] = []
            secret_values = list(secrets_plain.values())

            try:
                steps = sorted(workflow.steps, key=lambda st: st.step_order)
                idx = 0
                while idx < len(steps):
                    step = steps[idx]
                    run.current_step_order = step.step_order
                    await session.commit()

                    timeout_ms = step.timeout_ms or self._settings.automation.default_step_timeout_ms
                    resolved_input = self._resolve_template(
                        step.input_template, profile_data, secrets_plain
                    )
                    if idx == 0 and step.action_type == "goto" and run.target_url_override:
                        resolved_input = run.target_url_override

                    await self._run_pre_actions(page, active_root, step.healed_pre_actions)

                    started = time.perf_counter()
                    used_locator, err_msg = await self._try_step_locators(
                        page=page,
                        active_root=active_root,
                        step=step,
                        resolved_input=resolved_input,
                        timeout_ms=timeout_ms,
                        run_id=run_id,
                        extracted_items=extracted_items,
                    )

                    if err_msg is None:
                        if step.action_type == "switch_frame" and used_locator is not None:
                            active_root = self._enter_frame(page, used_locator)
                        duration_ms = int((time.perf_counter() - started) * 1000)
                        exec_row = StepExecution(
                            run_id=run_id,
                            step_id=step.id,
                            status="SUCCESS",
                            duration_ms=duration_ms,
                            used_locator=used_locator,
                        )
                        session.add(exec_row)
                        await session.commit()
                        await self._emit(
                            event_callback,
                            {
                                "run_id": run_id,
                                "step_order": step.step_order,
                                "status": "SUCCESS",
                            },
                        )
                        idx += 1
                        continue

                    safe_err = mask_secrets(err_msg, secret_values)

                    # Self-healing attempt when circuit breaker permits
                    healed_ok = False
                    if breaker.can_attempt_repair(step.id):
                        breaker.record_repair_attempt(step.id)
                        healed_ok, active_root = await self._attempt_ai_repair(
                            session=session,
                            run=run,
                            step=step,
                            page=page,
                            active_root=active_root,
                            resolved_input=resolved_input,
                            timeout_ms=timeout_ms,
                            error_message=safe_err,
                            secret_values=secret_values,
                            extracted_items=extracted_items,
                            started=started,
                            event_callback=event_callback,
                        )
                        if healed_ok:
                            idx += 1
                            continue

                    # Healing failed or disallowed -> record failure and check breaker
                    tripped = breaker.record_failure()
                    run.failure_count = breaker.run_failures
                    if not tripped and breaker.can_attempt_repair(step.id):
                        continue

                    screenshot_rel = await self._capture_screenshot(
                        page, run_id, f"paused_step_{step.step_order}.png"
                    )
                    paused_exec = StepExecution(
                        run_id=run_id,
                        step_id=step.id,
                        status="PAUSED",
                        duration_ms=int((time.perf_counter() - started) * 1000),
                        error_message=safe_err,
                        screenshot_path=screenshot_rel,
                    )
                    session.add(paused_exec)
                    run.status = "WAITING_HUMAN"
                    run.human_prompt = (
                        f"Step '{step.name}' failed: {safe_err[:240]}. "
                        "Fix manually, override locator, or abort."
                    )
                    await session.commit()

                    self._takeover.register_waiter(run_id)
                    await self._emit(
                        event_callback,
                        {
                            "run_id": run_id,
                            "step_order": step.step_order,
                            "status": "WAITING_HUMAN",
                            "prompt": run.human_prompt,
                        },
                    )
                    decision: ResumeDecision = await self._takeover.wait_for_decision(run_id)

                    if decision.action == "abort":
                        run.status = "ABORTED"
                        run.finished_at = datetime.now(UTC)
                        await session.commit()
                        await self._emit(event_callback, {"run_id": run_id, "status": "ABORTED"})
                        return run

                    if decision.action == "mark_step_complete":
                        session.add(
                            StepExecution(
                                run_id=run_id,
                                step_id=step.id,
                                status="SKIPPED",
                                duration_ms=0,
                                error_message="Marked complete by human operator",
                            )
                        )
                        run.status = "RUNNING"
                        run.human_prompt = None
                        await session.commit()
                        idx += 1
                        continue

                    # retry_step (with optional persisted override_locator)
                    if decision.override_locator is not None:
                        old_loc = step.healed_locator or (
                            step.locator_chain[0] if step.locator_chain else None
                        )
                        new_loc = decision.override_locator.model_dump()
                        step.healed_locator = new_loc
                        session.add(
                            RepairEvent(
                                run_id=run_id,
                                step_execution_id=paused_exec.id,
                                step_id=step.id,
                                repair_source="HUMAN_OVERRIDE",
                                repair_type="replace_locator",
                                old_locator=old_loc,
                                new_locator=new_loc,
                                reasoning="Manual locator override provided by operator.",
                                confidence=1.0,
                                tokens_used=0,
                            )
                        )
                    breaker.run_failures = 0
                    run.failure_count = 0
                    run.status = "RUNNING"
                    run.human_prompt = None
                    await session.commit()

                await context.storage_state(path=str(session_path))
                run.status = "COMPLETED"
                run.finished_at = datetime.now(UTC)
                if extracted_items:
                    run.extracted_output = extracted_items
                await session.commit()
                await self._emit(event_callback, {"run_id": run_id, "status": "COMPLETED"})
                return run
            except asyncio.CancelledError:
                run.status = "ABORTED"
                run.finished_at = datetime.now(UTC)
                await session.commit()
                raise
            except Exception as exc:  # noqa: BLE001 - safety net ensures run never wedges in RUNNING
                run.status = "FAILED"
                run.finished_at = datetime.now(UTC)
                msg = str(exc)
                if "Target page, context or browser has been closed" in msg:
                    msg = (
                        "Automated Chromium window was closed before the run completed. "
                        "Trigger the run again and leave the browser window open until it finishes."
                    )
                run.human_prompt = mask_secrets(msg, secret_values)
                await session.commit()
                await self._emit(event_callback, {"run_id": run_id, "status": "FAILED"})
                return run
            finally:
                self._takeover.clear(run_id)
                try:
                    await context.close()
                except PlaywrightError:
                    pass

    @staticmethod
    def _resolve_template(
        template: str | None,
        profile_data: dict[str, Any],
        secrets_plain: dict[str, str],
    ) -> str:
        if template is None:
            return ""
        text = _SECRET_PATTERN.sub(
            lambda m: secrets_plain.get(m.group(1), ""), template
        )

        def _sub_profile(match: re.Match[str]) -> str:
            key, fallback = match.group(1), match.group(2)
            val = profile_data.get(key)
            if val not in (None, ""):
                return str(val)
            return fallback if fallback is not None else ""

        return _PROFILE_PATTERN.sub(_sub_profile, text)

    @staticmethod
    def _enter_frame(page: Page, spec: dict[str, Any]) -> FrameLocator:
        strategy = spec.get("strategy", "css")
        value = str(spec.get("value", "iframe"))
        if strategy == "css":
            return page.frame_locator(value)
        return page.frame_locator(f"iframe[title='{value}'], iframe[name='{value}']")

    async def _run_pre_actions(
        self, page: Page, root: Page | FrameLocator, pre_actions: list[dict[str, Any]] | None
    ) -> None:
        if not pre_actions:
            return
        for action_spec in pre_actions:
            try:
                loc = resolve_playwright_locator(root, action_spec).first
                await loc.click(timeout=600)
                await self._wait_for_dialogs_hidden(page)
            except PlaywrightError as exc:
                logger.debug("Pre-action skipped: %s", exc)
                continue

    async def _try_step_locators(
        self,
        page: Page,
        active_root: Page | FrameLocator,
        step: WorkflowStep,
        resolved_input: str,
        timeout_ms: int,
        run_id: int,
        extracted_items: list[Any],
    ) -> tuple[dict[str, Any] | None, str | None]:
        if step.action_type == "goto":
            try:
                target = resolved_input or ""
                await page.goto(target, timeout=timeout_ms, wait_until="domcontentloaded")
                return None, None
            except PlaywrightError as exc:
                return None, str(exc)

        chain = ordered_locator_chain(step.healed_locator, step.locator_chain or [])
        if not chain:
            return None, f"Step '{step.name}' has no locators configured"

        last_err = "Unknown locator error"
        for spec in chain:
            effective_timeout = timeout_ms
            try:
                dialog_visible = await page.locator("[role='dialog'], [aria-modal='true']").first.is_visible()
                if dialog_visible and await resolve_playwright_locator(active_root, spec).count() == 0:
                    effective_timeout = min(timeout_ms, 1200)
            except PlaywrightError:
                pass
            try:
                await self._execute_action(
                    page=page,
                    active_root=active_root,
                    action_type=step.action_type,
                    spec=spec,
                    resolved_input=resolved_input,
                    timeout_ms=effective_timeout,
                    run_id=run_id,
                    extracted_items=extracted_items,
                )
                return spec, None
            except (PlaywrightError, AssertionError, ValueError, OSError) as exc:
                last_err = str(exc)
        return None, last_err

    async def _execute_action(
        self,
        page: Page,
        active_root: Page | FrameLocator,
        action_type: str,
        spec: dict[str, Any],
        resolved_input: str,
        timeout_ms: int,
        run_id: int,
        extracted_items: list[Any],
    ) -> None:
        if action_type == "switch_frame":
            frame_loc = self._enter_frame(page, spec)
            await frame_loc.locator("body").wait_for(state="attached", timeout=timeout_ms)
            return

        locator = resolve_playwright_locator(active_root, spec).first

        if action_type in {"click", "dismiss_modal"}:
            await locator.click(timeout=timeout_ms)
        elif action_type == "fill":
            await locator.fill(resolved_input, timeout=timeout_ms)
        elif action_type == "select_option":
            await locator.select_option(resolved_input, timeout=timeout_ms)
        elif action_type == "upload_file":
            file_path = Path(resolved_input)
            if not file_path.is_absolute():
                file_path = self._artifacts.resolve_safe_path(resolved_input)
            await locator.set_input_files(str(file_path), timeout=timeout_ms)
        elif action_type == "download_file":
            async with page.expect_download(timeout=timeout_ms) as dl_info:
                await locator.click(timeout=timeout_ms)
            download = await dl_info.value
            dest = self._artifacts.get_safe_download_dest(run_id, download.suggested_filename)
            await download.save_as(str(dest))
            extracted_items.append({"downloaded_file": dest.relative_to(self._artifacts.root_dir).as_posix()})
        elif action_type == "wait_for":
            await locator.wait_for(state="visible", timeout=timeout_ms)
        elif action_type == "assert_text":
            await locator.wait_for(state="visible", timeout=timeout_ms)
            actual = (await locator.inner_text(timeout=timeout_ms)).strip()
            if resolved_input not in actual:
                raise AssertionError(f"Expected text '{resolved_input}' not found in '{actual}'")
        elif action_type == "extract_paginated":
            cfg = json.loads(resolved_input) if resolved_input else {}
            next_spec = cfg.get("next_locator")
            max_pages = int(cfg.get("max_pages", 3))
            for _ in range(max_pages):
                rows = await locator.all_inner_texts()
                extracted_items.extend([r.strip() for r in rows if r.strip()])
                if not next_spec:
                    break
                next_btn = resolve_playwright_locator(active_root, next_spec).first
                if not await next_btn.is_visible():
                    break
                await next_btn.click(timeout=timeout_ms)
        else:
            raise ValueError(f"Unsupported action_type: {action_type}")

    def _save_download(self, run_id: int, download: Any) -> str:
        dest = self._artifacts.get_safe_download_dest(
            run_id, getattr(download, "suggested_filename", None)
        )
        return dest.relative_to(self._artifacts.root_dir).as_posix()

    async def _attempt_ai_repair(
        self,
        session: AsyncSession,
        run: WorkflowRun,
        step: WorkflowStep,
        page: Page,
        active_root: Page | FrameLocator,
        resolved_input: str,
        timeout_ms: int,
        error_message: str,
        secret_values: list[str],
        extracted_items: list[Any],
        started: float,
        event_callback: EventCallback | None,
    ) -> tuple[bool, Page | FrameLocator]:
        raw_aria = await self._capture_aria_yaml(page)
        pruned_aria = mask_secrets(
            prune_aria_snapshot(raw_aria, self._settings.self_healing),
            secret_values,
        )
        failed_loc = step.healed_locator or (step.locator_chain[0] if step.locator_chain else {})

        try:
            repair_result = await self._healer.propose_repair(
                step_name=step.name,
                action_type=step.action_type,
                failed_locator=failed_loc,
                error_message=error_message,
                pruned_aria=pruned_aria,
                page_url=page.url,
            )
        except Exception as exc:  # noqa: BLE001 - healer failures must trip circuit breaker cleanly
            logger.warning("AI repair failed: %s", mask_secrets(str(exc), secret_values))
            return False, active_root
        run.tokens_used += repair_result.tokens_used

        if not repair_result.accepted:
            return False, active_root

        proposal = repair_result.proposal
        dismiss_dict = proposal.dismiss_locator.model_dump() if proposal.dismiss_locator else None
        replace_dict = (
            proposal.replacement_locator.model_dump() if proposal.replacement_locator else None
        )
        candidate_spec = replace_dict or failed_loc
        total_tokens = repair_result.tokens_used

        try:
            if dismiss_dict is not None:
                await resolve_playwright_locator(active_root, dismiss_dict).first.click(
                    timeout=timeout_ms
                )
                await self._wait_for_dialogs_hidden(page)
                existing_pre = list(step.healed_pre_actions or [])
                if dismiss_dict not in existing_pre:
                    existing_pre.append(dismiss_dict)
                step.healed_pre_actions = existing_pre

            try:
                await self._execute_action(
                    page=page,
                    active_root=active_root,
                    action_type=step.action_type,
                    spec=candidate_spec,
                    resolved_input=resolved_input,
                    timeout_ms=timeout_ms,
                    run_id=run.id,
                    extracted_items=extracted_items,
                )
            except (PlaywrightError, AssertionError, ValueError, OSError):
                # Phase 2: Modal dismissal may have revealed a renamed/shifted underlying control.
                if (
                    dismiss_dict is None
                    or replace_dict is not None
                    or proposal.repair_type != "dismiss_modal_then_retry"
                ):
                    raise

                revealed_raw = await self._capture_aria_yaml(page)
                pruned_aria = mask_secrets(
                    prune_aria_snapshot(revealed_raw, self._settings.self_healing),
                    secret_values,
                )
                try:
                    phase2 = await self._healer.propose_repair(
                        step_name=step.name,
                        action_type=step.action_type,
                        failed_locator=failed_loc,
                        error_message="Target control missing after modal dismissal.",
                        pruned_aria=pruned_aria,
                        page_url=page.url,
                    )
                except Exception as phase2_exc:  # noqa: BLE001 - trip circuit breaker on healer failure
                    logger.warning(
                        "Phase-2 AI repair failed: %s", mask_secrets(str(phase2_exc), secret_values)
                    )
                    return False, active_root

                run.tokens_used += phase2.tokens_used
                total_tokens += phase2.tokens_used
                if not phase2.accepted or phase2.proposal.replacement_locator is None:
                    return False, active_root

                replace_dict = phase2.proposal.replacement_locator.model_dump()
                candidate_spec = replace_dict
                proposal = RepairProposal(
                    repair_type="dismiss_modal_and_replace_locator",
                    dismiss_locator=proposal.dismiss_locator,
                    replacement_locator=phase2.proposal.replacement_locator,
                    confidence=min(proposal.confidence, phase2.proposal.confidence),
                    reasoning=f"{proposal.reasoning} -> {phase2.proposal.reasoning}",
                )
                await self._execute_action(
                    page=page,
                    active_root=active_root,
                    action_type=step.action_type,
                    spec=candidate_spec,
                    resolved_input=resolved_input,
                    timeout_ms=timeout_ms,
                    run_id=run.id,
                    extracted_items=extracted_items,
                )
        except (PlaywrightError, AssertionError, ValueError, OSError) as retry_exc:
            logger.debug("Repaired step retry failed: %s", mask_secrets(str(retry_exc), secret_values))
            return False, active_root

        if step.action_type == "switch_frame":
            active_root = self._enter_frame(page, candidate_spec)

        if replace_dict is not None:
            step.healed_locator = replace_dict

        screenshot_rel = await self._capture_screenshot(page, run.id, f"healed_step_{step.step_order}.png")
        exec_row = StepExecution(
            run_id=run.id,
            step_id=step.id,
            status="HEALED",
            duration_ms=int((time.perf_counter() - started) * 1000),
            used_locator=candidate_spec,
            screenshot_path=screenshot_rel,
        )
        session.add(exec_row)
        await session.flush()

        session.add(
            RepairEvent(
                run_id=run.id,
                step_execution_id=exec_row.id,
                step_id=step.id,
                repair_source="AI",
                repair_type=proposal.repair_type,
                old_locator=failed_loc,
                new_locator=replace_dict,
                dismiss_locator=dismiss_dict,
                pruned_aria_snapshot=pruned_aria,
                screenshot_path=screenshot_rel,
                reasoning=proposal.reasoning,
                confidence=proposal.confidence,
                tokens_used=total_tokens,
            )
        )
        await session.commit()
        await self._emit(
            event_callback,
            {
                "run_id": run.id,
                "step_order": step.step_order,
                "status": "HEALED",
                "tokens_used": total_tokens,
            },
        )
        return True, active_root

    @staticmethod
    async def _wait_for_dialogs_hidden(page: Page) -> None:
        dialog = page.locator("[role='dialog'], [aria-modal='true']").first
        try:
            if await dialog.is_visible():
                await dialog.wait_for(state="hidden", timeout=1500)
        except PlaywrightError:
            pass

    @staticmethod
    async def _capture_aria_yaml(page: Page) -> str:
        return await page.locator("body").aria_snapshot()

    async def _capture_screenshot(self, page: Page, run_id: int, filename: str) -> str | None:
        try:
            png_bytes = await page.screenshot(full_page=True)
            return self._artifacts.save_bytes(run_id, filename, png_bytes)
        except (PlaywrightError, OSError) as exc:
            logger.debug("Screenshot capture failed: %s", exc)
            return None
