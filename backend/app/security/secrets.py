from __future__ import annotations

from collections.abc import Iterable

from cryptography.fernet import Fernet


class SecretCipher:
    """Symmetric Fernet cipher for storing portal credentials safely."""

    def __init__(self, key: str) -> None:
        if not key:
            raise ValueError("WEBPILOT_SECRET_KEY is required for secret encryption")
        self._fernet = Fernet(key.encode("utf-8"))

    def encrypt(self, value: str) -> str:
        return self._fernet.encrypt(value.encode("utf-8")).decode("utf-8")

    def decrypt(self, token: str) -> str:
        return self._fernet.decrypt(token.encode("utf-8")).decode("utf-8")


def mask_secrets(text: str, secret_values: Iterable[str]) -> str:
    """Replace non-empty secret strings inside logs/errors with '***'."""
    masked = text
    for secret in secret_values:
        if secret:
            masked = masked.replace(secret, "***")
    return masked
