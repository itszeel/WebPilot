from __future__ import annotations

import json
import os
from functools import lru_cache
from pathlib import Path

from pydantic import BaseModel, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class LLMConfig(BaseModel):
    provider: str = "google_genai"
    model: str = "gemini-3.5-flash-lite"
    temperature: float = 0.0
    request_timeout_sec: int = 20
    max_llm_retries: int = 2


class AutomationConfig(BaseModel):
    headless: bool = False
    default_step_timeout_ms: int = 8000
    max_concurrent_runs: int = 3
    allowed_origins: list[str] = Field(
        default_factory=lambda: ["http://localhost", "http://127.0.0.1"]
    )


class SelfHealingConfig(BaseModel):
    max_step_repairs: int = 2
    max_run_failures: int = 3
    min_repair_confidence: float = 0.65
    max_aria_tokens: int = 1500
    max_aria_label_chars: int = 80
    max_sibling_items: int = 15


class AutofillConfig(BaseModel):
    fuzzy_match_threshold: float = 0.82
    max_select_options_sent: int = 30
    send_raw_pii_to_llm: bool = False


class SchedulerConfig(BaseModel):
    enabled: bool = True
    poll_interval_sec: int = 15


class EnvSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    google_api_key: str = ""
    webpilot_secret_key: str = ""
    database_url: str = "sqlite+aiosqlite:///./webpilot.db"
    webpilot_config_path: str = "../config.json"


class AppSettings(BaseModel):
    llm: LLMConfig = Field(default_factory=LLMConfig)
    automation: AutomationConfig = Field(default_factory=AutomationConfig)
    self_healing: SelfHealingConfig = Field(default_factory=SelfHealingConfig)
    autofill: AutofillConfig = Field(default_factory=AutofillConfig)
    scheduler: SchedulerConfig = Field(default_factory=SchedulerConfig)
    env: EnvSettings = Field(default_factory=EnvSettings)
    artifacts_dir: Path = Path("artifacts")


def _resolve_config_path(raw_path: str) -> Path:
    candidate = Path(raw_path)
    if candidate.is_absolute():
        return candidate
    cwd_candidate = (Path.cwd() / candidate).resolve()
    if cwd_candidate.exists():
        return cwd_candidate
    backend_root = Path(__file__).resolve().parents[1]
    return (backend_root / candidate).resolve()


@lru_cache(maxsize=1)
def get_settings() -> AppSettings:
    env = EnvSettings()
    override_path = os.getenv("WEBPILOT_CONFIG_PATH") or env.webpilot_config_path
    cfg_path = _resolve_config_path(override_path)

    raw_data: dict = {}
    if cfg_path.exists():
        raw_data = json.loads(cfg_path.read_text(encoding="utf-8"))

    return AppSettings(
        llm=LLMConfig(**raw_data.get("llm", {})),
        automation=AutomationConfig(**raw_data.get("automation", {})),
        self_healing=SelfHealingConfig(**raw_data.get("self_healing", {})),
        autofill=AutofillConfig(**raw_data.get("autofill", {})),
        scheduler=SchedulerConfig(**raw_data.get("scheduler", {})),
        env=env,
    )
