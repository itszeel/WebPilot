from __future__ import annotations

import functools
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest
from playwright.async_api import async_playwright

EXTENSION_CONTENT_JS = (
    Path(__file__).resolve().parents[2] / "apps" / "extension" / "dist" / "content.js"
)
MOCK_PORTAL_DIST = Path(__file__).resolve().parents[2] / "apps" / "mock-portal" / "dist"


class _QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        return


@pytest.fixture
def mock_portal_server() -> str:
    if not (MOCK_PORTAL_DIST / "index.html").exists():
        pytest.skip("apps/mock-portal/dist not built")
    handler = functools.partial(_QuietHandler, directory=str(MOCK_PORTAL_DIST))
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    server.server_close()


@pytest.mark.asyncio
async def test_extension_content_script_inspects_and_injects_controlled_react_inputs(
    mock_portal_server: str,
) -> None:
    if not EXTENSION_CONTENT_JS.exists():
        pytest.skip("apps/extension/dist/content.js not built")

    content_bundle = EXTENSION_CONTENT_JS.read_text(encoding="utf-8")

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        context = await browser.new_context()
        page = await context.new_page()

        # Minimal chrome.runtime bridge so real content.js registers its message listener
        await page.add_init_script(
            """
            window.__wpHandlers = [];
            window.__wpStepEvents = [];
            window.chrome = {
              runtime: {
                sendMessage: (msg) => {
                  window.__wpStepEvents.push(msg);
                  return Promise.resolve();
                },
                onMessage: {
                  addListener: (fn) => window.__wpHandlers.push(fn),
                },
              },
            };
            window.__wpSend = (msg) => new Promise((resolve) => {
              for (const fn of window.__wpHandlers) {
                const isAsync = fn(msg, {}, (resp) => resolve(resp));
                if (!isAsync) break;
              }
            });
            """
        )

        try:
            await page.goto(mock_portal_server, wait_until="networkidle")
            await page.add_script_tag(content=content_bundle)

            # Also verify open Shadow DOM field discovery
            await page.evaluate(
                """
                const host = document.createElement('div');
                const shadow = host.attachShadow({ mode: 'open' });
                const inp = document.createElement('input');
                inp.id = 'shadow-code';
                inp.name = 'shadow_code';
                inp.setAttribute('aria-label', 'Shadow Code');
                shadow.appendChild(inp);
                document.body.appendChild(host);
                """
            )

            inspected = await page.evaluate("() => window.__wpSend({ action: 'INSPECT_FORM' })")
            fields = inspected["fields"]
            by_name = {f["name"]: f for f in fields if f["name"]}
            assert "company_name" in by_name
            assert "invoice_date" in by_name
            assert "vendor_tier" in by_name
            assert "shadow_code" in by_name
            sla_field = next(f for f in fields if f["input_type"] == "combobox")

            inject_resp = await page.evaluate(
                """
                (items) => window.__wpSend({ action: 'INJECT_VALUES', items })
                """,
                [
                    {"field_id": by_name["company_name"]["field_id"], "value": "Acme Robotics Inc."},
                    {"field_id": by_name["contact_email"]["field_id"], "value": "ops@acme.io"},
                    {"field_id": by_name["invoice_date"]["field_id"], "value": "12/31/2026"},
                    {"field_id": by_name["vendor_tier"]["field_id"], "value": "NonExistentTier"},
                    {"field_id": sla_field["field_id"], "value": "Priority (12h)"},
                    {"field_id": by_name["shadow_code"]["field_id"], "value": "SH-42"},
                ],
            )
            results = {r["field_id"]: r for r in inject_resp["results"]}
            assert results[by_name["company_name"]["field_id"]]["ok"] is True
            assert results[by_name["invoice_date"]["field_id"]]["ok"] is True
            assert results[sla_field["field_id"]]["ok"] is True
            assert results[by_name["shadow_code"]["field_id"]]["ok"] is True
            # Unmatched select reports per-field failure without aborting remaining fields
            assert results[by_name["vendor_tier"]["field_id"]]["ok"] is False

            # Confirm React state actually updated and step-change + file upload steps work end-to-end
            assert (
                await page.get_by_test_id("invoice-date-input").input_value()
                == "2026-12-31"
            )
            await page.get_by_test_id("step1-continue-btn").click()
            await page.wait_for_timeout(350)
            step_events = await page.evaluate("() => window.__wpStepEvents")
            assert any(e.get("action") == "STEP_FIELDS_CHANGED" for e in step_events)

            step2_inspected = await page.evaluate("() => window.__wpSend({ action: 'INSPECT_FORM' })")
            notes_field = next(f for f in step2_inspected["fields"] if f["name"] == "notes")
            await page.evaluate(
                "(items) => window.__wpSend({ action: 'INJECT_VALUES', items })",
                [{"field_id": notes_field["field_id"], "value": "Priority freight lane"}],
            )

            await page.get_by_test_id("step2-continue-btn").click()
            await page.wait_for_timeout(350)
            step3_inspected = await page.evaluate("() => window.__wpSend({ action: 'INSPECT_FORM' })")
            file_field = next(f for f in step3_inspected["fields"] if f["input_type"] == "file")
            file_inject = await page.evaluate(
                "(items) => window.__wpSend({ action: 'INJECT_VALUES', items })",
                [
                    {
                        "field_id": file_field["field_id"],
                        "value": "acme_vendor.json",
                        "file": {
                            "name": "acme_vendor.json",
                            "mime_type": "application/json",
                            "content_base64": "eyJjb21wYW55X25hbWUiOiAiQWNtZSJ9",
                        },
                    }
                ],
            )
            assert file_inject["results"][0]["ok"] is True

            await page.get_by_test_id("step3-continue-btn").click()
            await page.get_by_test_id("submit-portal-btn").click()
            receipt_text = await page.get_by_test_id("submission-receipt").inner_text()
            assert "Acme Robotics Inc." in receipt_text
            assert "ops@acme.io" in receipt_text
            assert "2026-12-31" in receipt_text
            assert "Priority (12h)" in receipt_text
            assert "acme_vendor.json" in receipt_text
            assert "Priority freight lane" in receipt_text
        finally:
            await browser.close()
