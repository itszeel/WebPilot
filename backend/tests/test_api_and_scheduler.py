from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from cryptography.fernet import Fernet
from httpx import ASGITransport, AsyncClient

from app.automation.scheduler import WorkflowScheduler
from app.config import AppSettings
from app.db.models import Workflow, WorkflowRun
from app.main import create_app


def _test_settings(tmp_path: Path) -> AppSettings:
    settings = AppSettings()
    settings.env.database_url = f"sqlite+aiosqlite:///{tmp_path / 'api_test.db'}"
    settings.env.webpilot_secret_key = Fernet.generate_key().decode("utf-8")
    settings.artifacts_dir = tmp_path / "artifacts"
    settings.scheduler.enabled = False
    settings.automation.headless = True
    return settings


@pytest.mark.asyncio
async def test_api_endpoints_secrets_validation_and_scheduler(tmp_path: Path) -> None:
    settings = _test_settings(tmp_path)
    app = create_app(settings=settings, launch_browser=False)

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            health = await client.get("/api/health")
            assert health.status_code == 200
            assert health.json()["status"] == "ok"

            cfg_resp = await client.get("/api/config")
            assert cfg_resp.status_code == 200
            cfg_body = cfg_resp.json()
            assert cfg_body["self_healing"]["max_step_repairs"] == 2
            assert "google_api_key" not in str(cfg_body).lower()
            assert "webpilot_secret_key" not in str(cfg_body).lower()

            # Secrets never return plaintext
            sec_create = await client.post(
                "/api/secrets",
                json={"name": "demo_pass", "value": "top-secret-123"},
            )
            assert sec_create.status_code == 201
            sec_list = await client.get("/api/secrets")
            assert sec_list.status_code == 200
            assert "top-secret-123" not in sec_list.text

            # Invalid cron fails with 422
            bad_wf = await client.post(
                "/api/workflows",
                json={
                    "name": "Bad Cron",
                    "target_url": "http://localhost:5174",
                    "schedule_cron": "not-a-cron",
                    "schedule_enabled": True,
                    "steps": [],
                },
            )
            assert bad_wf.status_code == 422

            # Valid workflow creation
            good_wf = await client.post(
                "/api/workflows",
                json={
                    "name": "Valid Flow",
                    "target_url": "http://localhost:5174",
                    "schedule_cron": "*/5 * * * *",
                    "schedule_enabled": False,
                    "steps": [
                        {
                            "step_order": 1,
                            "name": "Open",
                            "action_type": "goto",
                            "locator_chain": [],
                            "input_template": "http://localhost:5174",
                        }
                    ],
                },
            )
            assert good_wf.status_code == 201

            # Path traversal & cross-run/session escape blocked on artifact endpoint
            trav = await client.get("/api/workflows/runs/1/artifacts/%2e%2e%2f%2e%2e%2f.env")
            assert trav.status_code in {403, 404}
            sess_escape = await client.get(
                "/api/workflows/runs/1/artifacts/%2e%2e%2fsessions%2fmock_portal.json"
            )
            assert sess_escape.status_code == 403
            cross_run = await client.get(
                "/api/workflows/runs/1/artifacts/runs/2/paused_step_1.png"
            )
            assert cross_run.status_code == 403

            # PATCH /schedule preserves step IDs and workflow overrides
            wf_data = good_wf.json()
            orig_step_id = wf_data["steps"][0]["id"]
            sched_resp = await client.patch(
                f"/api/workflows/{wf_data['id']}/schedule",
                json={"schedule_enabled": True, "schedule_cron": "*/10 * * * *"},
            )
            assert sched_resp.status_code == 200
            assert sched_resp.json()["schedule_enabled"] is True
            assert sched_resp.json()["steps"][0]["id"] == orig_step_id

            # Seeded profiles exist and autofill/map resolves fuzzy fields
            profs = await client.get("/api/profiles")
            assert profs.status_code == 200
            acme = next(p for p in profs.json() if "Acme" in p["name"])
            prof_id = acme["id"]

            map_resp = await client.post(
                "/api/autofill/map",
                json={
                    "profile_id": prof_id,
                    "page_url": "http://localhost:5174",
                    "page_title": "Portal",
                    "fields": [
                        {"field_id": "f1", "name": "company_name", "label": "Company Name"},
                        {"field_id": "f2", "name": "contact_email", "label": "Contact Email"},
                    ],
                },
            )
            assert map_resp.status_code == 200
            assert map_resp.json()["fuzzy_matched_count"] == 2
            assert map_resp.json()["tokens_used"] == 0

            # Reset healed cache endpoint clears healed_locator and healed_pre_actions
            wfs_resp = await client.get("/api/workflows")
            assert wfs_resp.status_code == 200
            sauce_wf = next(w for w in wfs_resp.json() if "SauceDemo" in w["name"])
            assert sauce_wf["steps"][1]["locator_chain"][0]["value"] == "[data-test='username']"

            healed_create = await client.post(
                "/api/workflows",
                json={
                    "name": "Healed Cache Target",
                    "target_url": "http://localhost:5174",
                    "steps": [
                        {
                            "step_order": 1,
                            "name": "Click",
                            "action_type": "click",
                            "locator_chain": [{"strategy": "css", "value": "#orig"}],
                            "healed_locator": {"strategy": "css", "value": "#healed"},
                            "healed_pre_actions": [{"strategy": "text", "value": "Dismiss"}],
                        }
                    ],
                },
            )
            assert healed_create.status_code == 201
            healed_id = healed_create.json()["id"]
            reset_resp = await client.post(f"/api/workflows/{healed_id}/reset-cache")
            assert reset_resp.status_code == 200
            reset_step = reset_resp.json()["steps"][0]
            assert reset_step["healed_locator"] is None
            assert reset_step["healed_pre_actions"] is None

            # Disallowed target_url_override rejected with 422
            bad_override = await client.post(
                f"/api/workflows/{good_wf.json()['id']}/run",
                json={"target_url_override": "https://evil.example/steal"},
            )
            assert bad_override.status_code == 422

            # Upstream LLM error in /api/autofill/map gracefully falls back to Stage-1 fuzzy matches
            class _FailingRunnable:
                async def ainvoke(self, _messages):  # type: ignore[no-untyped-def]
                    raise OSError("404 model not found")

            class _FailingFactory:
                def structured_model(self, _schema):  # type: ignore[no-untyped-def]
                    return _FailingRunnable()

            orig_factory = app.state.llm_factory
            app.state.llm_factory = _FailingFactory()
            try:
                err_map = await client.post(
                    "/api/autofill/map",
                    json={
                        "profile_id": prof_id,
                        "page_url": "http://localhost:5174",
                        "page_title": "Portal",
                        "fields": [
                            {"field_id": "f_ok", "name": "company_name", "label": "Company Name"},
                            {"field_id": "f_unk", "name": "mystery_field", "label": "Mystery Field"},
                        ],
                    },
                )
                assert err_map.status_code == 200
                body = err_map.json()
                assert body["fuzzy_matched_count"] == 1
                assert body["tokens_used"] == 0
                assert "404 model not found" in (body.get("warning") or "")
            finally:
                app.state.llm_factory = orig_factory

            # Scheduler skips workflows with active RUNNING/WAITING_HUMAN runs
            triggered: list[int] = []

            async def _fake_trigger(workflow_id: int, trigger_type: str = "scheduled") -> int:
                triggered.append(workflow_id)
                return 999

            session_factory = app.state.session_factory
            async with session_factory() as s:
                wf = Workflow(
                    name="Scheduled Flow",
                    target_url="http://localhost:5174",
                    schedule_cron="* * * * *",
                    schedule_enabled=True,
                )
                s.add(wf)
                await s.flush()
                s.add(WorkflowRun(workflow_id=wf.id, status="WAITING_HUMAN"))
                await s.commit()
                active_wf_id = wf.id

            scheduler = WorkflowScheduler(session_factory, _fake_trigger, poll_interval_sec=15)
            await scheduler.tick(now=datetime.now(UTC) + timedelta(minutes=2))
            assert active_wf_id not in triggered
