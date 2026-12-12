from __future__ import annotations

import asyncio
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest
from cryptography.fernet import Fernet
from playwright.async_api import async_playwright

from app.automation.circuit_breaker import HumanTakeoverRegistry, ResumeDecision
from app.automation.runner import WorkflowRunner
from app.config import AppSettings
from app.db.models import (
    Profile,
    Secret,
    Workflow,
    WorkflowRun,
    WorkflowStep,
)
from app.db.session import create_engine_and_sessionmaker, init_db
from app.schemas.repair import LocatorSpec, RepairProposal, RepairResult
from app.security.secrets import SecretCipher
from app.storage.artifacts import ArtifactStore


class _TestPortalHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        return

    def do_GET(self) -> None:
        if self.path.startswith("/normal"):
            html = """
            <html><body>
              <input id="company" aria-label="Company" />
              <input id="pw" type="password" aria-label="Password" />
              <button id="submit-btn" onclick="document.getElementById('out').textContent =
                document.getElementById('company').value + ':' + document.getElementById('pw').value">
                Save Normal
              </button>
              <div id="out"></div>
            </body></html>
            """
        elif self.path == "/broken":
            html = """
            <html><body>
              <div id="promo-modal" role="dialog" aria-modal="true"
                   style="position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:99">
                <button id="close-promo" onclick="document.getElementById('promo-modal').remove()">
                  Close Promo
                </button>
              </div>
              <button id="confirm-order" onclick="document.getElementById('out').textContent='HEALED_OK'">
                Continue Next
              </button>
              <div id="out"></div>
            </body></html>
            """
        elif self.path == "/radix-modal-broken":
            html = """
            <html><body>
              <div id="app-root" aria-hidden="true">
                <input id="org-title-v2" aria-label="Organization Legal Name" />
              </div>
              <div id="radix-dialog" role="dialog" aria-modal="true"
                   style="position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:99">
                <button id="dismiss-notice" onclick="setTimeout(() => {
                  document.getElementById('radix-dialog').style.display='none';
                  document.getElementById('app-root').removeAttribute('aria-hidden');
                }, 150)">Dismiss Notice</button>
              </div>
            </body></html>
            """
        elif self.path == "/unrecoverable":
            html = """
            <html><body>
              <button id="step2-ok" onclick="document.getElementById('out').textContent='STEP2_OK'">
                Step 2 Finish
              </button>
              <div id="out"></div>
            </body></html>
            """
        elif self.path.startswith("/download"):
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Disposition", 'attachment; filename="../../.env"')
            body = b"downloaded-content"
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        elif self.path == "/secret-leak":
            html = """
            <html><body>
              <button id="secret-btn">s3cr3t!</button>
              <button id="missing-target" style="display:none">Hidden</button>
            </body></html>
            """
        elif self.path.startswith("/cookie"):
            cookie_val = self.path.split("val=")[-1]
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.send_header("Set-Cookie", f"wp_user={cookie_val}; Path=/")
            body = b"""
            <html><body>
              <div id="cookie-val"></div>
              <script>document.getElementById('cookie-val').textContent = document.cookie;</script>
            </body></html>
            """
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        else:
            self.send_response(404)
            self.end_headers()
            return

        body = html.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


@pytest.fixture
def test_server() -> str:
    server = ThreadingHTTPServer(("127.0.0.1", 0), _TestPortalHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    server.server_close()


class _FakeHealer:
    def __init__(self, mode: str = "heal") -> None:
        self.calls = 0
        self.mode = mode
        self.last_aria: str = ""

    async def propose_repair(self, **kwargs: Any) -> RepairResult:
        self.calls += 1
        self.last_aria = str(kwargs.get("pruned_aria", ""))
        if self.mode == "raise":
            raise RuntimeError("GOOGLE_API_KEY missing during repair")
        if self.mode == "low_confidence":
            return RepairResult(
                accepted=False,
                proposal=RepairProposal(
                    repair_type="cannot_repair",
                    confidence=0.2,
                    reasoning="Cannot locate control",
                ),
                tokens_used=55,
                rejection_reason="Low confidence",
            )
        return RepairResult(
            accepted=True,
            proposal=RepairProposal(
                repair_type="dismiss_modal_and_replace_locator",
                dismiss_locator=LocatorSpec(strategy="role", role="button", value="Close Promo"),
                replacement_locator=LocatorSpec(
                    strategy="role", role="button", value="Continue Next"
                ),
                confidence=0.95,
                reasoning="Dismissed blocking modal and updated button locator.",
            ),
            tokens_used=120,
        )


def _make_settings(tmp_path: Path) -> AppSettings:
    settings = AppSettings()
    settings.automation.headless = True
    settings.automation.default_step_timeout_ms = 1200
    settings.self_healing.max_step_repairs = 1
    settings.self_healing.max_run_failures = 2
    settings.env.webpilot_secret_key = Fernet.generate_key().decode("utf-8")
    settings.artifacts_dir = tmp_path / "artifacts"
    return settings


@pytest.mark.asyncio
async def test_runner_normal_broken_replay_human_takeover_and_isolation(
    tmp_path: Path, test_server: str
) -> None:
    settings = _make_settings(tmp_path)
    cipher = SecretCipher(settings.env.webpilot_secret_key)
    artifacts = ArtifactStore(settings.artifacts_dir)
    engine, session_factory = create_engine_and_sessionmaker(
        f"sqlite+aiosqlite:///{tmp_path / 'test.db'}"
    )
    await init_db(engine)

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        try:
            # 1. Normal deterministic flow (0 healer calls, templates + masking)
            async with session_factory() as s:
                profile = Profile(
                    name="Acme",
                    source_type="json",
                    structured_data={"company_name": "Acme Corp"},
                )
                secret = Secret(name="portal_pw", encrypted_value=cipher.encrypt("s3cr3t!"))
                wf_normal = Workflow(
                    name="Normal Flow",
                    target_url=f"{test_server}/normal",
                    session_name="normal-sess",
                )
                s.add_all([profile, secret, wf_normal])
                await s.flush()
                s.add_all(
                    [
                        WorkflowStep(
                            workflow_id=wf_normal.id,
                            step_order=1,
                            name="Open",
                            action_type="goto",
                            locator_chain=[],
                            input_template=f"{test_server}/normal",
                        ),
                        WorkflowStep(
                            workflow_id=wf_normal.id,
                            step_order=2,
                            name="Fill Company",
                            action_type="fill",
                            locator_chain=[{"strategy": "css", "value": "#company"}],
                            input_template="{{profile.company_name}}",
                        ),
                        WorkflowStep(
                            workflow_id=wf_normal.id,
                            step_order=3,
                            name="Fill Password",
                            action_type="fill",
                            locator_chain=[{"strategy": "css", "value": "#pw"}],
                            input_template="{{secret:portal_pw}}",
                            mask_in_logs=True,
                        ),
                        WorkflowStep(
                            workflow_id=wf_normal.id,
                            step_order=4,
                            name="Submit",
                            action_type="click",
                            locator_chain=[{"strategy": "css", "value": "#submit-btn"}],
                        ),
                        WorkflowStep(
                            workflow_id=wf_normal.id,
                            step_order=5,
                            name="Verify Output",
                            action_type="assert_text",
                            locator_chain=[{"strategy": "css", "value": "#out"}],
                            input_template="Acme Corp:s3cr3t!",
                        ),
                    ]
                )
                await s.flush()
                run_normal = WorkflowRun(workflow_id=wf_normal.id, profile_id=profile.id)
                s.add(run_normal)
                await s.commit()
                run_normal_id = run_normal.id

            healer_zero = _FakeHealer()
            takeover = HumanTakeoverRegistry()
            runner = WorkflowRunner(
                session_factory=session_factory,
                browser=browser,
                settings=settings,
                artifacts=artifacts,
                healer=healer_zero,
                cipher=cipher,
                takeover_registry=takeover,
            )
            res_normal = await runner.execute_run(run_normal_id)
            assert res_normal.status == "COMPLETED"
            assert res_normal.tokens_used == 0
            assert healer_zero.calls == 0

            # target_url_override overrides step-1 goto without mutating step definition
            async with session_factory() as s:
                run_override = WorkflowRun(
                    workflow_id=wf_normal.id,
                    profile_id=profile.id,
                    target_url_override=f"{test_server}/normal?override=1",
                )
                s.add(run_override)
                await s.commit()
                run_override_id = run_override.id
            res_ovr = await runner.execute_run(run_override_id)
            assert res_ovr.status == "COMPLETED"
            async with session_factory() as s:
                wf_check = await s.get(Workflow, wf_normal.id)
                assert wf_check is not None
                assert wf_check.target_url == f"{test_server}/normal"

            # 2. Compound break (?broken): Run 1 heals, Run 2 replays at 0 calls
            async with session_factory() as s:
                wf_broken = Workflow(
                    name="Broken Flow",
                    target_url=f"{test_server}/broken",
                    session_name="broken-sess",
                )
                s.add(wf_broken)
                await s.flush()
                s.add_all(
                    [
                        WorkflowStep(
                            workflow_id=wf_broken.id,
                            step_order=1,
                            name="Open Broken",
                            action_type="goto",
                            locator_chain=[],
                            input_template=f"{test_server}/broken",
                        ),
                        WorkflowStep(
                            workflow_id=wf_broken.id,
                            step_order=2,
                            name="Click Submit",
                            action_type="click",
                            locator_chain=[{"strategy": "testid", "value": "old-submit"}],
                        ),
                        WorkflowStep(
                            workflow_id=wf_broken.id,
                            step_order=3,
                            name="Verify Healed",
                            action_type="assert_text",
                            locator_chain=[{"strategy": "css", "value": "#out"}],
                            input_template="HEALED_OK",
                        ),
                    ]
                )
                await s.flush()
                run_b1 = WorkflowRun(workflow_id=wf_broken.id)
                s.add(run_b1)
                await s.commit()
                run_b1_id = run_b1.id
                wf_broken_id = wf_broken.id

            healer_heal = _FakeHealer(mode="heal")
            runner_heal = WorkflowRunner(
                session_factory=session_factory,
                browser=browser,
                settings=settings,
                artifacts=artifacts,
                healer=healer_heal,
                cipher=cipher,
                takeover_registry=takeover,
            )
            res_b1 = await runner_heal.execute_run(run_b1_id)
            assert res_b1.status == "COMPLETED"
            assert healer_heal.calls == 1
            assert res_b1.tokens_used == 120

            async with session_factory() as s:
                run_b2 = WorkflowRun(workflow_id=wf_broken_id)
                s.add(run_b2)
                await s.commit()
                run_b2_id = run_b2.id

            res_b2 = await runner_heal.execute_run(run_b2_id)
            assert res_b2.status == "COMPLETED"
            assert healer_heal.calls == 1  # Zero new AI calls on replay!
            assert res_b2.tokens_used == 0

            # 3. Unrecoverable step trips circuit breaker -> WAITING_HUMAN -> mark_step_complete
            async with session_factory() as s:
                wf_pause = Workflow(
                    name="Pause Flow",
                    target_url=f"{test_server}/unrecoverable",
                    session_name="pause-sess",
                )
                s.add(wf_pause)
                await s.flush()
                s.add_all(
                    [
                        WorkflowStep(
                            workflow_id=wf_pause.id,
                            step_order=1,
                            name="Open Page",
                            action_type="goto",
                            locator_chain=[],
                            input_template=f"{test_server}/unrecoverable",
                        ),
                        WorkflowStep(
                            workflow_id=wf_pause.id,
                            step_order=2,
                            name="Missing Step",
                            action_type="click",
                            locator_chain=[{"strategy": "css", "value": "#does-not-exist"}],
                        ),
                        WorkflowStep(
                            workflow_id=wf_pause.id,
                            step_order=3,
                            name="Finish Step",
                            action_type="click",
                            locator_chain=[{"strategy": "css", "value": "#step2-ok"}],
                        ),
                    ]
                )
                await s.flush()
                run_pause = WorkflowRun(workflow_id=wf_pause.id)
                s.add(run_pause)
                await s.commit()
                run_pause_id = run_pause.id

            healer_fail = _FakeHealer(mode="low_confidence")
            runner_pause = WorkflowRunner(
                session_factory=session_factory,
                browser=browser,
                settings=settings,
                artifacts=artifacts,
                healer=healer_fail,
                cipher=cipher,
                takeover_registry=takeover,
            )
            paused_seen = asyncio.Event()

            async def _on_event(evt: dict[str, Any]) -> None:
                if evt.get("status") == "WAITING_HUMAN":
                    paused_seen.set()

            task = asyncio.create_task(runner_pause.execute_run(run_pause_id, _on_event))
            await asyncio.wait_for(paused_seen.wait(), timeout=10.0)
            takeover.resolve_waiter(run_pause_id, ResumeDecision(action="mark_step_complete"))
            res_pause = await asyncio.wait_for(task, timeout=10.0)
            assert res_pause.status == "COMPLETED"

            # 4. Concurrent runs do not leak cookies across distinct sessions
            async with session_factory() as s:
                wf_a = Workflow(name="Sess A", target_url=f"{test_server}/cookie?val=alpha", session_name="alpha")
                wf_b = Workflow(name="Sess B", target_url=f"{test_server}/cookie?val=beta", session_name="beta")
                s.add_all([wf_a, wf_b])
                await s.flush()
                for wf, val in ((wf_a, "alpha"), (wf_b, "beta")):
                    s.add_all(
                        [
                            WorkflowStep(
                                workflow_id=wf.id,
                                step_order=1,
                                name="Set Cookie",
                                action_type="goto",
                                locator_chain=[],
                                input_template=f"{test_server}/cookie?val={val}",
                            ),
                            WorkflowStep(
                                workflow_id=wf.id,
                                step_order=2,
                                name="Assert Cookie",
                                action_type="assert_text",
                                locator_chain=[{"strategy": "css", "value": "#cookie-val"}],
                                input_template=f"wp_user={val}",
                            ),
                        ]
                    )
                await s.flush()
                r_a = WorkflowRun(workflow_id=wf_a.id)
                r_b = WorkflowRun(workflow_id=wf_b.id)
                s.add_all([r_a, r_b])
                await s.commit()
                ra_id, rb_id = r_a.id, r_b.id

            res_a, res_b = await asyncio.gather(
                runner.execute_run(ra_id),
                runner.execute_run(rb_id),
            )
            assert res_a.status == "COMPLETED"
            assert res_b.status == "COMPLETED"

            # 5. RuntimeError in healer does not wedge run in RUNNING, masks secrets in ARIA,
            #    max_step_repairs=0 disables healing, and download_file sanitizes filename
            async with session_factory() as s:
                wf_guard = Workflow(
                    name="Guard Flow",
                    target_url=f"{test_server}/secret-leak",
                    session_name="guard-sess",
                    max_step_repairs=1,
                )
                s.add(wf_guard)
                await s.flush()
                s.add_all(
                    [
                        WorkflowStep(
                            workflow_id=wf_guard.id,
                            step_order=1,
                            name="Open Leak",
                            action_type="goto",
                            locator_chain=[],
                            input_template=f"{test_server}/secret-leak",
                        ),
                        WorkflowStep(
                            workflow_id=wf_guard.id,
                            step_order=2,
                            name="Click Missing",
                            action_type="click",
                            locator_chain=[{"strategy": "css", "value": "#nope"}],
                        ),
                    ]
                )
                await s.flush()
                r_err = WorkflowRun(workflow_id=wf_guard.id)
                s.add(r_err)
                await s.commit()
                r_err_id = r_err.id

            healer_raise = _FakeHealer(mode="raise")
            runner_raise = WorkflowRunner(
                session_factory=session_factory,
                browser=browser,
                settings=settings,
                artifacts=artifacts,
                healer=healer_raise,
                cipher=cipher,
                takeover_registry=takeover,
            )
            paused_raise = asyncio.Event()

            async def _on_raise_evt(evt: dict[str, Any]) -> None:
                if evt.get("status") == "WAITING_HUMAN":
                    paused_raise.set()

            t_raise = asyncio.create_task(runner_raise.execute_run(r_err_id, _on_raise_evt))
            await asyncio.wait_for(paused_raise.wait(), timeout=10.0)
            assert "s3cr3t!" not in healer_raise.last_aria
            takeover.resolve_waiter(r_err_id, ResumeDecision(action="abort"))
            res_raise = await asyncio.wait_for(t_raise, timeout=10.0)
            assert res_raise.status == "ABORTED"

            # max_step_repairs=0 disables AI healing + download_file strips ../
            async with session_factory() as s:
                wf_zero = Workflow(
                    name="Zero Repair + Download",
                    target_url=f"{test_server}/normal",
                    session_name="dl-sess",
                    max_step_repairs=0,
                )
                s.add(wf_zero)
                await s.flush()
                s.add_all(
                    [
                        WorkflowStep(
                            workflow_id=wf_zero.id,
                            step_order=1,
                            name="Open Normal",
                            action_type="goto",
                            locator_chain=[],
                            input_template=f"{test_server}/normal",
                        ),
                        WorkflowStep(
                            workflow_id=wf_zero.id,
                            step_order=2,
                            name="Missing No Heal",
                            action_type="click",
                            locator_chain=[{"strategy": "css", "value": "#nope"}],
                        ),
                    ]
                )
                await s.flush()
                r_zero = WorkflowRun(workflow_id=wf_zero.id)
                s.add(r_zero)
                await s.commit()
                r_zero_id = r_zero.id

            healer_count = _FakeHealer(mode="heal")
            runner_zero = WorkflowRunner(
                session_factory=session_factory,
                browser=browser,
                settings=settings,
                artifacts=artifacts,
                healer=healer_count,
                cipher=cipher,
                takeover_registry=takeover,
            )
            paused_zero = asyncio.Event()

            async def _on_zero_evt(evt: dict[str, Any]) -> None:
                if evt.get("status") == "WAITING_HUMAN":
                    paused_zero.set()

            t_zero = asyncio.create_task(runner_zero.execute_run(r_zero_id, _on_zero_evt))
            await asyncio.wait_for(paused_zero.wait(), timeout=10.0)
            assert healer_count.calls == 0
            takeover.resolve_waiter(r_zero_id, ResumeDecision(action="abort"))
            await asyncio.wait_for(t_zero, timeout=10.0)

            # Download traversal containment check
            async with session_factory() as s:
                wf_dl = Workflow(name="DL Flow", target_url=f"{test_server}/normal", session_name="dl2")
                s.add(wf_dl)
                await s.flush()
                s.add(
                    WorkflowStep(
                        workflow_id=wf_dl.id,
                        step_order=1,
                        name="Trigger Download",
                        action_type="download_file",
                        locator_chain=[{"strategy": "css", "value": "#dl-link"}],
                    )
                )
                await s.flush()
                r_dl = WorkflowRun(workflow_id=wf_dl.id)
                s.add(r_dl)
                await s.commit()
                r_dl_id = r_dl.id

            dl_page_html = f'<a id="dl-link" href="{test_server}/download">Download</a>'
            ctx = await browser.new_context(accept_downloads=True)
            dl_p = await ctx.new_page()
            await dl_p.set_content(dl_page_html)
            async with dl_p.expect_download() as dl_info:
                await dl_p.locator("#dl-link").click()
            dl_obj = await dl_info.value
            saved_rel = runner._save_download(r_dl_id, dl_obj)
            assert saved_rel.startswith(f"runs/{r_dl_id}/")
            direct_dest = artifacts.get_safe_download_dest(r_dl_id, "../../.env")
            assert direct_dest.parent == artifacts.get_run_dir(r_dl_id)
            assert direct_dest.name == ".env"
            assert not (tmp_path / ".env").exists()
            await dl_obj.save_as(str(artifacts.resolve_run_artifact(r_dl_id, saved_rel)))
            assert artifacts.resolve_run_artifact(r_dl_id, saved_rel).read_bytes() == b"downloaded-content"
            await ctx.close()
        finally:
            await browser.close()
            await engine.dispose()


@pytest.mark.asyncio
async def test_two_phase_modal_dismissal_and_selector_repair_and_replay(
    tmp_path: Path, test_server: str
) -> None:
    """Verify two-phase healing when an aria-hidden dialog hides renamed controls."""
    settings = _make_settings(tmp_path)
    cipher = SecretCipher(settings.env.webpilot_secret_key)
    artifacts = ArtifactStore(settings.artifacts_dir)
    engine, session_factory = create_engine_and_sessionmaker(
        f"sqlite+aiosqlite:///{tmp_path / 'two_phase.db'}"
    )
    await init_db(engine)

    class _TwoPhaseHealer:
        def __init__(self) -> None:
            self.calls: list[str] = []

        async def propose_repair(self, **kwargs: Any) -> RepairResult:
            aria = str(kwargs.get("pruned_aria", ""))
            self.calls.append(aria)
            if "Organization Legal Name" not in aria:
                return RepairResult(
                    accepted=True,
                    proposal=RepairProposal(
                        repair_type="dismiss_modal_then_retry",
                        dismiss_locator=LocatorSpec(
                            strategy="role", role="button", value="Dismiss Notice"
                        ),
                        confidence=0.92,
                        reasoning="Modal hides form; dismiss first.",
                    ),
                    tokens_used=90,
                )
            return RepairResult(
                accepted=True,
                proposal=RepairProposal(
                    repair_type="replace_locator",
                    replacement_locator=LocatorSpec(
                        strategy="role", role="textbox", value="Organization Legal Name"
                    ),
                    confidence=0.96,
                    reasoning="Updated field label after modal dismissed.",
                ),
                tokens_used=85,
            )

    healer = _TwoPhaseHealer()
    takeover = HumanTakeoverRegistry()

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        try:
            async with session_factory() as s:
                wf = Workflow(
                    name="Radix Modal Flow",
                    target_url=f"{test_server}/radix-modal-broken",
                    session_name="radix-sess",
                )
                s.add(wf)
                await s.flush()
                s.add_all(
                    [
                        WorkflowStep(
                            workflow_id=wf.id,
                            step_order=1,
                            name="Open",
                            action_type="goto",
                            locator_chain=[],
                            input_template=f"{test_server}/radix-modal-broken",
                        ),
                        WorkflowStep(
                            workflow_id=wf.id,
                            step_order=2,
                            name="Fill Org",
                            action_type="fill",
                            locator_chain=[{"strategy": "testid", "value": "company-name-input"}],
                            input_template="Acme Robotics Inc.",
                        ),
                    ]
                )
                await s.flush()
                r1 = WorkflowRun(workflow_id=wf.id)
                s.add(r1)
                await s.commit()
                wf_id, r1_id = wf.id, r1.id

            runner = WorkflowRunner(
                session_factory=session_factory,
                browser=browser,
                settings=settings,
                artifacts=artifacts,
                healer=healer,
                cipher=cipher,
                takeover_registry=takeover,
            )
            res1 = await runner.execute_run(r1_id)
            assert res1.status == "COMPLETED"
            assert res1.tokens_used == 175
            assert len(healer.calls) == 2

            # Replay should run deterministically with 0 AI calls
            async with session_factory() as s:
                r2 = WorkflowRun(workflow_id=wf_id)
                s.add(r2)
                await s.commit()
                r2_id = r2.id

            res2 = await runner.execute_run(r2_id)
            assert res2.status == "COMPLETED"
            assert res2.tokens_used == 0
            assert len(healer.calls) == 2
        finally:
            await browser.close()
            await engine.dispose()
