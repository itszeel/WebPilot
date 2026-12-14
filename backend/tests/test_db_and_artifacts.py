from pathlib import Path

import pytest
from sqlalchemy import inspect

from app.db.models import (
    AutofillLog,
    Profile,
    RepairEvent,
    Secret,
    StepExecution,
    Workflow,
    WorkflowRun,
    WorkflowStep,
)
from app.db.session import Base, create_engine_and_sessionmaker, init_db
from app.storage.artifacts import ArtifactStore


@pytest.mark.asyncio
async def test_all_eight_tables_and_workflow_run_relations() -> None:
    engine, session_factory = create_engine_and_sessionmaker("sqlite+aiosqlite:///:memory:")
    await init_db(engine)

    async with engine.begin() as conn:
        table_names = await conn.run_sync(lambda sync_conn: set(inspect(sync_conn).get_table_names()))

    expected = {
        "profiles",
        "secrets",
        "workflows",
        "workflow_steps",
        "workflow_runs",
        "step_executions",
        "repair_events",
        "autofill_logs",
        "field_mapping_cache",
    }
    assert expected.issubset(table_names)

    async with session_factory() as session:
        profile = Profile(
            name="Acme Vendor",
            source_type="json",
            raw_filename="acme.json",
            structured_data={"company_name": "Acme Corp"},
        )
        secret = Secret(name="portal_pw", encrypted_value="encrypted-token")
        wf = Workflow(
            name="Mock Onboarding",
            description="Test workflow",
            target_url="http://localhost:5174",
            session_name="mock-default",
            schedule_cron="*/5 * * * *",
            schedule_enabled=False,
        )
        session.add_all([profile, secret, wf])
        await session.flush()

        step = WorkflowStep(
            workflow_id=wf.id,
            step_order=1,
            name="Submit",
            action_type="click",
            locator_chain=[{"strategy": "testid", "value": "submit-btn"}],
            healed_pre_actions=[{"strategy": "role", "role": "button", "value": "Close"}],
            healed_locator={"strategy": "role", "role": "button", "value": "Continue"},
        )
        session.add(step)
        await session.flush()

        run = WorkflowRun(
            workflow_id=wf.id,
            profile_id=profile.id,
            trigger_type="manual",
            status="COMPLETED",
        )
        session.add(run)
        await session.flush()

        exec_row = StepExecution(
            run_id=run.id,
            step_id=step.id,
            status="HEALED",
            duration_ms=42,
            used_locator={"strategy": "role", "role": "button", "value": "Continue"},
        )
        session.add(exec_row)
        await session.flush()

        repair = RepairEvent(
            run_id=run.id,
            step_execution_id=exec_row.id,
            step_id=step.id,
            repair_source="AI",
            repair_type="dismiss_modal_and_replace_locator",
            old_locator={"strategy": "testid", "value": "submit-btn"},
            new_locator={"strategy": "role", "role": "button", "value": "Continue"},
            dismiss_locator={"strategy": "role", "role": "button", "value": "Close"},
            pruned_aria_snapshot="- button \"Continue\"",
            reasoning="Shifted ID and promotional modal",
            confidence=0.91,
            tokens_used=240,
        )
        log = AutofillLog(
            profile_id=profile.id,
            page_url="http://localhost:5174",
            page_title="Vendor Portal",
            total_fields=4,
            fuzzy_matched_count=3,
            ai_matched_count=1,
            injected_count=4,
            tokens_used=95,
            field_mappings=[],
        )
        session.add_all([repair, log])
        await session.commit()

        assert Base.metadata.tables.keys() == expected
        assert repair.id is not None
        assert run.profile_id == profile.id

    await engine.dispose()


def test_artifact_store_saves_files_and_blocks_path_traversal(tmp_path: Path) -> None:
    store = ArtifactStore(tmp_path)
    rel_path = store.save_bytes(7, "step_1.png", b"PNGDATA")
    assert rel_path == "runs/7/step_1.png"

    resolved = store.resolve_safe_path(rel_path)
    assert resolved.read_bytes() == b"PNGDATA"

    text_rel = store.save_text(7, "aria.txt", "- button \"OK\"")
    assert store.resolve_safe_path(text_rel).read_text(encoding="utf-8") == '- button "OK"'

    sess = store.get_session_path("sauce_user")
    assert sess.name == "sauce_user.json"
    assert sess.parent.name == "sessions"

    with pytest.raises(ValueError):
        store.resolve_safe_path("../../.env")

    with pytest.raises(ValueError):
        store.resolve_safe_path("/etc/passwd")

    with pytest.raises(ValueError):
        store.resolve_run_artifact(1, "../sessions/mock_portal.json")

    with pytest.raises(ValueError):
        store.resolve_run_artifact(1, "runs/2/paused_step_1.png")


@pytest.mark.asyncio
async def test_init_db_upgrades_legacy_sqlite_workflow_runs(tmp_path: Path) -> None:
    db_file = tmp_path / "legacy.db"
    engine, session_factory = create_engine_and_sessionmaker(f"sqlite+aiosqlite:///{db_file}")

    async with engine.begin() as conn:
        await conn.exec_driver_sql(
            """
            CREATE TABLE workflow_runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                workflow_id INTEGER NOT NULL,
                profile_id INTEGER,
                trigger_type VARCHAR(20) NOT NULL DEFAULT 'manual',
                status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
                current_step_order INTEGER NOT NULL DEFAULT 1,
                failure_count INTEGER NOT NULL DEFAULT 0,
                tokens_used INTEGER NOT NULL DEFAULT 0,
                started_at DATETIME,
                finished_at DATETIME,
                extracted_output JSON,
                human_prompt TEXT
            )
            """
        )

    await init_db(engine)

    async with engine.begin() as conn:
        cols = (await conn.exec_driver_sql("PRAGMA table_info(workflow_runs)")).fetchall()
        assert "target_url_override" in {row[1] for row in cols}

    async with session_factory() as session:
        wf = Workflow(name="Legacy Test", target_url="http://localhost:5174")
        session.add(wf)
        await session.flush()
        run = WorkflowRun(
            workflow_id=wf.id,
            target_url_override="http://localhost:5174/?broken=1",
        )
        session.add(run)
        await session.commit()
        assert run.id is not None

    await engine.dispose()
