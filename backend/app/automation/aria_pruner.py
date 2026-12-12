from __future__ import annotations

import re

from app.config import SelfHealingConfig

KEEP_ROLES = (
    "button",
    "link",
    "textbox",
    "combobox",
    "checkbox",
    "radio",
    "menuitem",
    "tab",
    "dialog",
    "alert",
    "heading",
    "listitem",
    "option",
    "searchbox",
    "spinbutton",
    "switch",
)

_ROLE_LINE_RE = re.compile(r'^(\s*-\s+)([a-zA-Z0-9_-]+)(.*)$')
_QUOTED_TEXT_RE = re.compile(r'"([^"]*)"')
_DELIMITER_RE = re.compile(r"</?untrusted_page_snapshot>", re.IGNORECASE)


def _truncate_quoted_labels(rest: str, max_chars: int) -> str:
    def _repl(match: re.Match[str]) -> str:
        text = _DELIMITER_RE.sub("", match.group(1))
        if len(text) <= max_chars:
            return f'"{text}"'
        return f'"{text[: max_chars - 3]}..."'

    return _QUOTED_TEXT_RE.sub(_repl, rest)


def prune_aria_snapshot(raw_aria: str, settings: SelfHealingConfig) -> str:
    """Filter Playwright ARIA YAML to interactive/landmark nodes within a strict token budget."""
    kept_lines: list[str] = []
    sibling_counts: dict[tuple[int, str], int] = {}

    for raw_line in raw_aria.splitlines():
        if not raw_line.strip():
            continue
        match = _ROLE_LINE_RE.match(raw_line)
        if not match:
            continue

        prefix, role, rest = match.groups()
        role_lower = role.lower()
        if role_lower not in KEEP_ROLES:
            continue

        indent = len(prefix) - len(prefix.lstrip())
        bucket = (indent, role_lower)
        sibling_counts[bucket] = sibling_counts.get(bucket, 0) + 1
        if sibling_counts[bucket] > settings.max_sibling_items:
            continue

        cleaned_rest = _truncate_quoted_labels(rest, settings.max_aria_label_chars)
        kept_lines.append(f"{prefix}{role_lower}{cleaned_rest}")

    max_chars = max(200, settings.max_aria_tokens * 4)
    body_lines: list[str] = []
    running_chars = 0
    wrapper_overhead = len("<untrusted_page_snapshot>\n\n</untrusted_page_snapshot>")
    for line in kept_lines:
        if running_chars + len(line) + 1 + wrapper_overhead > max_chars:
            break
        body_lines.append(line)
        running_chars += len(line) + 1

    inner = "\n".join(body_lines)
    return f"<untrusted_page_snapshot>\n{inner}\n</untrusted_page_snapshot>"
