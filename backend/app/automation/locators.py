from __future__ import annotations

from typing import Any

from playwright.async_api import FrameLocator, Locator, Page


def resolve_playwright_locator(root: Page | FrameLocator, spec: dict[str, Any]) -> Locator:
    """Compile a JSON LocatorSpec dict into a Playwright Locator."""
    strategy = spec.get("strategy", "css")
    value = str(spec.get("value", ""))

    if strategy == "role":
        role = spec.get("role") or "button"
        return root.get_by_role(role, name=value)  # type: ignore[arg-type]
    if strategy == "label":
        return root.get_by_label(value)
    if strategy == "testid":
        return root.get_by_test_id(value)
    if strategy == "placeholder":
        return root.get_by_placeholder(value)
    if strategy == "text":
        return root.get_by_text(value)
    return root.locator(value)


def ordered_locator_chain(
    healed_locator: dict[str, Any] | None,
    locator_chain: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Return ordered fallback locators prioritizing previously healed locator."""
    chain: list[dict[str, Any]] = []
    if healed_locator:
        chain.append(healed_locator)
    for item in locator_chain:
        if item != healed_locator:
            chain.append(item)
    return chain
