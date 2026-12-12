from __future__ import annotations

import csv
import io
import json
from typing import Any

import pymupdf
from langchain_core.messages import HumanMessage, SystemMessage

from app.llm.factory import extract_tokens_used
from app.schemas.autofill import ExtractedProfileSchema

_PDF_SYSTEM_PROMPT = (
    "Extract clean snake_case key-value fields from the uploaded document text "
    "for form autofill (e.g. company_name, contact_email, invoice_number, invoice_date, "
    "tax_id, first_name, last_name, phone, address, postal_code)."
)


async def parse_document(
    filename: str,
    raw_bytes: bytes,
    llm_factory: Any,
) -> tuple[str, dict[str, Any]]:
    """Parse JSON, CSV (0 tokens) or PDF (one-time LangChain extraction) into flat dict."""
    lower = filename.lower()
    if lower.endswith(".json"):
        parsed = json.loads(raw_bytes.decode("utf-8"))
        if isinstance(parsed, list) and parsed and isinstance(parsed[0], dict):
            return "json", parsed[0]
        if isinstance(parsed, dict):
            return "json", parsed
        raise ValueError("JSON document must be an object or array of objects")

    if lower.endswith(".csv"):
        text = raw_bytes.decode("utf-8-sig")
        reader = csv.DictReader(io.StringIO(text))
        rows = list(reader)
        if not rows:
            raise ValueError("CSV file has no data rows")
        cleaned = {k.strip(): (v or "").strip() for k, v in rows[0].items() if k}
        return "csv", cleaned

    if lower.endswith(".pdf"):
        doc = pymupdf.open(stream=raw_bytes, filetype="pdf")
        pages_text = [page.get_text("text") for page in doc]
        doc.close()
        full_text = "\n".join(pages_text).strip()[:12000]
        if not full_text:
            raise ValueError("PDF contains no extractable text")

        runnable = llm_factory.structured_model(ExtractedProfileSchema)
        res = await runnable.ainvoke(
            [
                SystemMessage(content=_PDF_SYSTEM_PROMPT),
                HumanMessage(content=f"<document_text>\n{full_text}\n</document_text>"),
            ]
        )
        extract_tokens_used(res.get("raw"))
        schema: ExtractedProfileSchema | None = res.get("parsed")
        if schema is None:
            raise RuntimeError("Failed to extract structured fields from PDF")
        structured: dict[str, Any] = {
            "_document_type": schema.document_type,
            "_summary": schema.summary,
        }
        for item in schema.fields:
            if item.key and item.value:
                structured[item.key] = item.value
        return "pdf", structured

    raise ValueError("Unsupported file type; upload .json, .csv, or .pdf")
