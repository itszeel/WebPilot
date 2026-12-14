from __future__ import annotations

import asyncio
import functools
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest
from cryptography.fernet import Fernet
from httpx import ASGITransport, AsyncClient

from app.config import AppSettings
from app.main import create_app
from app.schemas.repair import LocatorSpec, RepairProposal, RepairResult

MOCK_PORTAL_DIST = Path(__file__).resolve().parents[2] / "apps" / "mock-portal" / "dist"


class _QuietStaticHandler(SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        return


@pytest.fixture
def mock_portal_url() -> str:
    if not (MOCK_PORTAL_DIST / "index.html").exists():
        pytest.skip("apps/mock-portal/dist not built")
    handler = functools.partial(_QuietStaticHandler, directory=str(MOCK_PORTAL_DIST))
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    server.server_close()


class _FaultInjectionHealer:
    """Deterministic test double returning realistic repairs for ?broken=1 and rejecting ?broken=2."""

    def __init__(self) -> None:
        self.calls = 0

    async def propose_repair(
        self,
        step_name: str,
        pruned_aria: str,
        page_url: str,
        **_kwargs: Any,
    ) -> RepairResult:
        self.calls += 1
        if "broken=2" in page_url:
            return RepairResult(
                accepted=False,
                proposal=RepairProposal(
                    repair_type="cannot_repair",
                    confidence=0.1,
                    reasoning="Portal in maintenance mode (?broken=2).",
                ),
                tokens_used=45,
                rejection_reason="Cannot repair maintenance page",
            )

        dismiss = (
            LocatorSpec(strategy="role", role="button", value="Dismiss Notice")
            if "Dismiss Notice" in pruned_aria
            else None
        )
        mapping = {
            "Fill Company Name": LocatorSpec(strategy="testid", value="org-legal-title-v2"),
            "Fill Contact Email": LocatorSpec(strategy="testid", value="billing-inbox-v2"),
            "Fill Invoice Date": LocatorSpec(strategy="testid", value="statement-date-v2"),
            "Fill Tax ID": LocatorSpec(strategy="testid", value="ein-tax-code-v2"),
            "Accept Terms": LocatorSpec(strategy="testid", value="consent-policy-v2"),
            "Continue to Step 2": LocatorSpec(strategy="testid", value="wizard-next-v2"),
            "Continue to Document Upload": LocatorSpec(strategy="testid", value="wizard-docs-v2"),
            "Continue to Review": LocatorSpec(strategy="testid", value="wizard-review-v2"),
            "Submit Onboarding": LocatorSpec(strategy="testid", value="finalize-onboarding-v2"),
        }
        replacement = mapping.get(step_name)
        repair_type = (
            "dismiss_modal_and_replace_locator"
            if dismiss and replacement
            else "replace_locator"
        )
        return RepairResult(
            accepted=replacement is not None,
            proposal=RepairProposal(
                repair_type=repair_type,
                dismiss_locator=dismiss,
                replacement_locator=replacement,
                confidence=0.94 if replacement else 0.2,
                reasoning=f"Healed shifted control for {step_name}",
            ),
            tokens_used=110,
        )


async def _poll_until_done(client: AsyncClient, run_id: int, target_statuses: set[str]) -> dict[str, Any]:
    for _ in range(80):
        resp = await client.get(f"/api/workflows/runs/{run_id}")
        assert resp.status_code == 200
        data = resp.json()
        if data["status"] in target_statuses:
            return data
        await asyncio.sleep(0.15)
    raise AssertionError(f"Run {run_id} did not reach {target_statuses}")


@pytest.mark.asyncio
async def test_e2e_mock_portal_fault_injection_and_zero_token_replay(
    tmp_path: Path, mock_portal_url: str
) -> None:
    settings = AppSettings()
    settings.env.database_url = f"sqlite+aiosqlite:///{tmp_path / 'e2e.db'}"
    settings.env.webpilot_secret_key = Fernet.generate_key().decode("utf-8")
    settings.artifacts_dir = tmp_path / "artifacts"
    settings.automation.headless = True
    settings.automation.default_step_timeout_ms = 1200
    settings.self_healing.max_step_repairs = 1
    settings.self_healing.max_run_failures = 2
    settings.scheduler.enabled = False

    healer = _FaultInjectionHealer()
    app = create_app(settings=settings, launch_browser=True, healer_override=healer)

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            profiles = (await client.get("/api/profiles")).json()
            acme = next(p for p in profiles if "Acme" in p["name"])
            workflows = (await client.get("/api/workflows")).json()
            mock_wf = next(w for w in workflows if "Mock Portal" in w["name"])

            # Update goto step URL to ephemeral static test server (Normal mode)
            steps_normal = [
                {
                    **s,
                    "input_template": mock_portal_url if s["action_type"] == "goto" else s["input_template"],
                }
                for s in mock_wf["steps"]
            ]
            upd = await client.put(
                f"/api/workflows/{mock_wf['id']}",
                json={
                    "name": mock_wf["name"],
                    "description": mock_wf["description"],
                    "target_url": mock_portal_url,
                    "session_name": "e2e_mock",
                    "steps": steps_normal,
                },
            )
            assert upd.status_code == 200

            # Run 1: Normal -> 0 AI calls
            r1 = await client.post(
                f"/api/workflows/{mock_wf['id']}/run",
                json={"profile_id": acme["id"]},
            )
            assert r1.status_code == 201
            r1_done = await _poll_until_done(client, r1.json()["id"], {"COMPLETED", "FAILED"})
            assert r1_done["status"] == "COMPLETED"
            assert healer.calls == 0
            assert r1_done["tokens_used"] == 0

            # Switch to ?broken=1
            broken_url = f"{mock_portal_url}/?broken=1"
            steps_broken = [
                {
                    **s,
                    "input_template": broken_url if s["action_type"] == "goto" else s["input_template"],
                }
                for s in upd.json()["steps"]
            ]
            await client.put(
                f"/api/workflows/{mock_wf['id']}",
                json={
                    "name": mock_wf["name"],
                    "description": mock_wf["description"],
                    "target_url": broken_url,
                    "session_name": "e2e_mock",
                    "steps": steps_broken,
                },
            )

            # Run 2: ?broken=1 self-heals modal + shifted controls
            r2 = await client.post(
                f"/api/workflows/{mock_wf['id']}/run",
                json={"profile_id": acme["id"]},
            )
            r2_done = await _poll_until_done(client, r2.json()["id"], {"COMPLETED", "FAILED"})
            assert r2_done["status"] == "COMPLETED"
            assert healer.calls > 0
            assert len(r2_done["repair_events"]) > 0
            calls_after_heal = healer.calls

            # Run 3: ?broken=1 replays deterministically at 0 new AI calls
            r3 = await client.post(
                f"/api/workflows/{mock_wf['id']}/run",
                json={"profile_id": acme["id"]},
            )
            r3_done = await _poll_until_done(client, r3.json()["id"], {"COMPLETED", "FAILED"})
            assert r3_done["status"] == "COMPLETED"
            assert healer.calls == calls_after_heal
            assert r3_done["tokens_used"] == 0

            # Run 4: ?broken=2 trips circuit breaker -> WAITING_HUMAN -> abort
            catastrophic_url = f"{mock_portal_url}/?broken=2"
            wf_now = (await client.get("/api/workflows")).json()
            cur_wf = next(w for w in wf_now if w["id"] == mock_wf["id"])
            steps_b2 = [
                {
                    **s,
                    "input_template": catastrophic_url if s["action_type"] == "goto" else s["input_template"],
                }
                for s in cur_wf["steps"]
            ]
            await client.put(
                f"/api/workflows/{mock_wf['id']}",
                json={
                    "name": cur_wf["name"],
                    "description": cur_wf["description"],
                    "target_url": catastrophic_url,
                    "session_name": "e2e_mock",
                    "steps": steps_b2,
                },
            )
            r4 = await client.post(
                f"/api/workflows/{mock_wf['id']}/run",
                json={"profile_id": acme["id"]},
            )
            r4_paused = await _poll_until_done(
                client, r4.json()["id"], {"WAITING_HUMAN", "FAILED"}
            )
            assert r4_paused["status"] == "WAITING_HUMAN"

            res = await client.post(
                f"/api/workflows/runs/{r4_paused['id']}/resume",
                json={"action": "abort"},
            )
            assert res.status_code == 200
            r4_aborted = await _poll_until_done(client, r4_paused["id"], {"ABORTED"})
            assert r4_aborted["status"] == "ABORTED"
