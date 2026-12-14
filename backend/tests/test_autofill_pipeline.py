from types import SimpleNamespace

import pymupdf
import pytest

from app.autofill.ai_mapper import AutofillMapper
from app.autofill.doc_parser import parse_document
from app.autofill.fuzzy_matcher import fuzzy_match_fields
from app.config import AppSettings
from app.schemas.autofill import (
    ExtractedField,
    ExtractedProfileSchema,
    FieldKeyMapping,
    FieldMappingBatch,
    FormFieldIn,
)


class _SpyStructuredRunnable:
    def __init__(self, parsed_obj, total_tokens: int = 80) -> None:  # type: ignore[no-untyped-def]
        self._parsed = parsed_obj
        self._tokens = total_tokens
        self.invocations: list[object] = []

    async def ainvoke(self, messages):  # type: ignore[no-untyped-def]
        self.invocations.append(messages)
        return {
            "raw": SimpleNamespace(usage_metadata={"total_tokens": self._tokens}),
            "parsed": self._parsed,
            "parsing_error": None,
        }


class _SpyLLMFactory:
    def __init__(self, runnable: _SpyStructuredRunnable) -> None:
        self._runnable = runnable

    def structured_model(self, _schema):  # type: ignore[no-untyped-def]
        return self._runnable


def _build_pdf_bytes(text: str) -> bytes:
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((72, 72), text)
    return doc.tobytes()


@pytest.mark.asyncio
async def test_parse_document_json_csv_zero_tokens_and_pdf_with_pymupdf() -> None:
    spy_fail = _SpyLLMFactory(_SpyStructuredRunnable(None))

    src_json, data_json = await parse_document(
        "vendor.json", b'{"company_name": "Acme Corp", "zip": "94105"}', spy_fail
    )
    assert src_json == "json"
    assert data_json["company_name"] == "Acme Corp"
    assert len(spy_fail._runnable.invocations) == 0

    src_csv, data_csv = await parse_document(
        "candidate.csv",
        b"first_name,email,phone\nJane,jane@example.com,555-0100\n",
        spy_fail,
    )
    assert src_csv == "csv"
    assert data_csv["first_name"] == "Jane"
    assert data_csv["email"] == "jane@example.com"
    assert len(spy_fail._runnable.invocations) == 0

    pdf_bytes = _build_pdf_bytes("Invoice #INV-9021\nVendor: Nova Labs\nTotal: 4200.00")
    extracted = ExtractedProfileSchema(
        document_type="invoice",
        summary="Invoice from Nova Labs",
        fields=[
            ExtractedField(key="invoice_number", value="INV-9021"),
            ExtractedField(key="company_name", value="Nova Labs"),
        ],
    )
    spy_pdf = _SpyLLMFactory(_SpyStructuredRunnable(extracted, 140))
    src_pdf, data_pdf = await parse_document("invoice.pdf", pdf_bytes, spy_pdf)
    assert src_pdf == "pdf"
    assert data_pdf["invoice_number"] == "INV-9021"
    assert data_pdf["company_name"] == "Nova Labs"
    assert len(spy_pdf._runnable.invocations) == 1


def test_fuzzy_matcher_resolves_aliases_without_llm() -> None:
    fields = [
        FormFieldIn(field_id="f1", name="fname", label="First Name"),
        FormFieldIn(field_id="f2", name="e-mail", label="Work E-mail"),
        FormFieldIn(field_id="f3", name="ref_code_x", label="Internal Reference"),
    ]
    profile = {"first_name": "Jane", "email": "jane@acme.io", "tax_id": "999-12-3456"}

    matched, unmapped = fuzzy_match_fields(fields, profile, threshold=0.82)
    by_id = {m.field_id: m for m in matched}

    assert by_id["f1"].value == "Jane"
    assert by_id["f1"].method == "fuzzy"
    assert by_id["f2"].value == "jane@acme.io"
    assert [u.field_id for u in unmapped] == ["f3"]


@pytest.mark.asyncio
async def test_ai_mapper_sends_keys_only_when_pii_redacted() -> None:
    settings = AppSettings()
    settings.autofill.send_raw_pii_to_llm = False

    fields = [
        FormFieldIn(field_id="f1", name="fname", label="First Name"),
        FormFieldIn(field_id="f2", name="ref_code_x", label="Tax Identifier"),
    ]
    profile = {
        "first_name": "Jane",
        "tax_id": "999-12-3456",
        "email": "secret@acme.io",
    }

    batch = FieldMappingBatch(
        mappings=[
            FieldKeyMapping(
                field_id="f2",
                profile_key="tax_id",
                confidence=0.91,
            )
        ]
    )
    runnable = _SpyStructuredRunnable(batch, total_tokens=75)
    mapper = AutofillMapper(_SpyLLMFactory(runnable), settings)

    mapped, tokens_used = await mapper.map_fields(fields, profile)
    assert tokens_used == 75

    sent_payload = str(runnable.invocations[0])
    assert "999-12-3456" not in sent_payload
    assert "secret@acme.io" not in sent_payload
    assert "tax_id" in sent_payload

    by_id = {m.field_id: m for m in mapped}
    assert by_id["f1"].method == "fuzzy"
    assert by_id["f1"].value == "Jane"
    assert by_id["f2"].method == "ai"
    assert by_id["f2"].value == "999-12-3456"


@pytest.mark.asyncio
async def test_autofill_map_caches_llm_results_and_skips_file_inputs(tmp_path) -> None:  # type: ignore[no-untyped-def]
    from cryptography.fernet import Fernet
    from httpx import ASGITransport, AsyncClient

    from app.main import create_app

    settings = AppSettings()
    settings.env.database_url = f"sqlite+aiosqlite:///{tmp_path / 'cache_test.db'}"
    settings.env.webpilot_secret_key = Fernet.generate_key().decode("utf-8")
    settings.artifacts_dir = tmp_path / "artifacts"
    settings.scheduler.enabled = False

    batch = FieldMappingBatch(
        mappings=[
            FieldKeyMapping(field_id="f2", profile_key="tax_id", confidence=0.91),
            FieldKeyMapping(field_id="f3", profile_key=None, confidence=0.0),
        ]
    )
    runnable = _SpyStructuredRunnable(batch, total_tokens=486)
    app = create_app(settings=settings, launch_browser=False)

    async with app.router.lifespan_context(app):
        app.state.llm_factory = _SpyLLMFactory(runnable)
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            profiles = (await client.get("/api/profiles")).json()
            acme = next(p for p in profiles if "Acme" in p["name"])

            payload = {
                "profile_id": acme["id"],
                "page_url": "http://localhost:5174",
                "page_title": "Vendor Portal",
                "fields": [
                    {"field_id": "f1", "name": "company_name", "label": "Company Name"},
                    {"field_id": "f2", "name": "mystery_ein", "label": "Mystery EIN"},
                    {"field_id": "f3", "name": "unknown_extra", "label": "Unknown Extra"},
                    {
                        "field_id": "f4",
                        "tag": "input",
                        "input_type": "file",
                        "name": "supporting_document",
                        "label": "Supporting Document",
                    },
                ],
            }

            first = await client.post("/api/autofill/map", json=payload)
            assert first.status_code == 200
            body1 = first.json()
            assert body1["tokens_used"] == 486
            assert body1["fuzzy_matched_count"] == 1
            assert body1["ai_matched_count"] == 1
            assert len(runnable.invocations) == 1
            assert "supporting_document" not in str(runnable.invocations[0])

            # Second inspect of the same form must hit SQLite cache with 0 LLM calls
            second = await client.post("/api/autofill/map", json=payload)
            assert second.status_code == 200
            body2 = second.json()
            assert body2["tokens_used"] == 0
            assert body2["fuzzy_matched_count"] == 1
            assert body2["ai_matched_count"] == 1
            assert len(runnable.invocations) == 1
            f2_second = next(m for m in body2["mapped_fields"] if m["field_id"] == "f2")
            assert f2_second["value"] == acme["structured_data"]["tax_id"]

            # Updating the profile invalidates its cache
            upd = await client.patch(
                f"/api/profiles/{acme['id']}",
                json={
                    "name": acme["name"],
                    "structured_data": {**acme["structured_data"], "extra_ref": "REF-1"},
                },
            )
            assert upd.status_code == 200
            third = await client.post("/api/autofill/map", json=payload)
            assert third.status_code == 200
            assert len(runnable.invocations) == 2

            # Seeded SauceDemo profile resolves Swag Labs login & checkout at 0 LLM tokens
            sauce_prof = next(p for p in profiles if "SauceDemo" in p["name"])
            sauce_resp = await client.post(
                "/api/autofill/map",
                json={
                    "profile_id": sauce_prof["id"],
                    "page_url": "https://www.saucedemo.com/",
                    "page_title": "Swag Labs",
                    "fields": [
                        {
                            "field_id": "s1",
                            "name": "user-name",
                            "id": "user-name",
                            "placeholder": "Username",
                            "aria_label": "Username",
                        },
                        {
                            "field_id": "s2",
                            "input_type": "password",
                            "name": "password",
                            "id": "password",
                            "placeholder": "Password",
                            "aria_label": "Password",
                        },
                        {"field_id": "s3", "name": "firstName", "placeholder": "First Name"},
                        {"field_id": "s4", "name": "lastName", "placeholder": "Last Name"},
                        {"field_id": "s5", "name": "postalCode", "placeholder": "Zip/Postal Code"},
                    ],
                },
            )
            assert sauce_resp.status_code == 200
            sauce_body = sauce_resp.json()
            assert sauce_body["tokens_used"] == 0
            assert sauce_body["fuzzy_matched_count"] == 5
            by_fid = {m["field_id"]: m for m in sauce_body["mapped_fields"]}
            assert by_fid["s1"]["value"] == "standard_user"
            assert by_fid["s2"]["value"] == "secret_sauce"
            assert by_fid["s3"]["value"] == "Jane"
            assert by_fid["s4"]["value"] == "Doe"
            assert by_fid["s5"]["value"] == "94105"
