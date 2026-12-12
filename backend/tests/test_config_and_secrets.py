import json
from pathlib import Path

import pytest
from cryptography.fernet import Fernet

from app.config import AppSettings, get_settings
from app.security.secrets import SecretCipher, mask_secrets


def test_get_settings_loads_root_config_json(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("WEBPILOT_CONFIG_PATH", raising=False)
    get_settings.cache_clear()
    settings = get_settings()

    assert isinstance(settings, AppSettings)
    assert settings.llm.model == "gemini-3.5-flash-lite"
    assert settings.self_healing.max_step_repairs == 2
    assert settings.self_healing.max_aria_tokens == 1500
    assert settings.autofill.send_raw_pii_to_llm is False


def test_get_settings_respects_custom_config_path(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    custom = {
        "llm": {"model": "gemini-2.5-pro"},
        "self_healing": {"max_step_repairs": 4, "max_aria_tokens": 900},
    }
    cfg_file = tmp_path / "custom_config.json"
    cfg_file.write_text(json.dumps(custom), encoding="utf-8")

    monkeypatch.setenv("WEBPILOT_CONFIG_PATH", str(cfg_file))
    get_settings.cache_clear()
    settings = get_settings()

    assert settings.llm.model == "gemini-2.5-pro"
    assert settings.self_healing.max_step_repairs == 4
    assert settings.self_healing.max_aria_tokens == 900
    get_settings.cache_clear()


def test_secret_cipher_round_trip_and_masking() -> None:
    key = Fernet.generate_key().decode("utf-8")
    cipher = SecretCipher(key)

    token = cipher.encrypt("super-secret-pass!")
    assert token != "super-secret-pass!"
    assert cipher.decrypt(token) == "super-secret-pass!"

    masked = mask_secrets(
        "Filling password super-secret-pass! for user admin",
        ["super-secret-pass!", ""],
    )
    assert masked == "Filling password *** for user admin"
