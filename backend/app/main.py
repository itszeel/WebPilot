from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from cryptography.fernet import Fernet
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from playwright.async_api import async_playwright

from app.api.autofill import router as autofill_router
from app.api.profiles import router as profiles_router
from app.api.secrets import router as secrets_router
from app.api.workflows import router as workflows_router
from app.automation.circuit_breaker import HumanTakeoverRegistry
from app.automation.healer import SelfHealer
from app.automation.runner import WorkflowRunner
from app.automation.scheduler import WorkflowScheduler
from app.config import AppSettings, get_settings
from app.db.models import WorkflowRun
from app.db.session import create_engine_and_sessionmaker, init_db
from app.llm.factory import LLMClientFactory
from app.security.secrets import SecretCipher
from app.seeds.demo_data import seed_demo_data
from app.storage.artifacts import ArtifactStore


def create_app(
    settings: AppSettings | None = None,
    launch_browser: bool = True,
    healer_override: Any = None,
) -> FastAPI:
    resolved_settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        engine, session_factory = create_engine_and_sessionmaker(
            resolved_settings.env.database_url
        )
        await init_db(engine)
        await seed_demo_data(session_factory)

        secret_key = resolved_settings.env.webpilot_secret_key.strip()
        if not secret_key or secret_key == "paste_generated_fernet_key_here":
            logging.getLogger(__name__).warning(
                "WEBPILOT_SECRET_KEY unset/placeholder; generating ephemeral Fernet key."
            )
            secret_key = Fernet.generate_key().decode("utf-8")

        try:
            cipher = SecretCipher(secret_key)
        except ValueError:
            logging.getLogger(__name__).warning(
                "WEBPILOT_SECRET_KEY invalid; generating ephemeral Fernet key."
            )
            cipher = SecretCipher(Fernet.generate_key().decode("utf-8"))
        artifacts = ArtifactStore(resolved_settings.artifacts_dir)
        llm_factory = LLMClientFactory(resolved_settings)
        healer = healer_override or SelfHealer(llm_factory, resolved_settings)
        takeover_registry = HumanTakeoverRegistry()

        app.state.settings = resolved_settings
        app.state.engine = engine
        app.state.session_factory = session_factory
        app.state.cipher = cipher
        app.state.artifacts = artifacts
        app.state.llm_factory = llm_factory
        app.state.takeover_registry = takeover_registry
        app.state.run_event_queues = {}
        app.state.bg_tasks = set()

        pw = None
        browser = None
        runner: WorkflowRunner | None = None
        if launch_browser:
            pw = await async_playwright().start()
            browser = await pw.chromium.launch(headless=resolved_settings.automation.headless)
            runner = WorkflowRunner(
                session_factory=session_factory,
                browser=browser,
                settings=resolved_settings,
                artifacts=artifacts,
                healer=healer,
                cipher=cipher,
                takeover_registry=takeover_registry,
            )

        async def _broadcast(run_id: int, event: dict[str, Any]) -> None:
            for q in list(app.state.run_event_queues.get(run_id, [])):
                await q.put(event)

        async def _trigger_run(
            workflow_id: int,
            trigger_type: str = "manual",
            profile_id: int | None = None,
            target_url_override: str | None = None,
        ) -> int:
            async with session_factory() as session:
                run = WorkflowRun(
                    workflow_id=workflow_id,
                    profile_id=profile_id,
                    trigger_type=trigger_type,
                    target_url_override=target_url_override,
                    status="PENDING",
                )
                session.add(run)
                await session.commit()
                await session.refresh(run)
                run_id = run.id

            if runner is not None:
                task = asyncio.create_task(
                    runner.execute_run(run_id, lambda evt: _broadcast(run_id, evt))
                )
                app.state.bg_tasks.add(task)
                task.add_done_callback(app.state.bg_tasks.discard)
            return run_id

        app.state.trigger_run = _trigger_run
        app.state.runner = runner

        scheduler = WorkflowScheduler(
            session_factory=session_factory,
            trigger_fn=_trigger_run,
            poll_interval_sec=resolved_settings.scheduler.poll_interval_sec,
        )
        app.state.scheduler = scheduler
        if resolved_settings.scheduler.enabled:
            scheduler.start()

        try:
            yield
        finally:
            await scheduler.stop()
            for task in list(app.state.bg_tasks):
                task.cancel()
            if browser is not None:
                await browser.close()
            if pw is not None:
                await pw.stop()
            await engine.dispose()

    app = FastAPI(title="WebPilot API", version="0.1.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(workflows_router)
    app.include_router(profiles_router)
    app.include_router(secrets_router)
    app.include_router(autofill_router)

    @app.get("/api/health")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/api/config")
    async def read_sanitized_config() -> dict[str, Any]:
        return resolved_settings.model_dump(exclude={"env", "artifacts_dir"})

    return app


app = create_app()
