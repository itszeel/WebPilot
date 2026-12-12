from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class FormFieldIn(BaseModel):
    field_id: str
    tag: str = "input"
    input_type: str = "text"
    name: str = ""
    id: str = ""
    label: str = ""
    placeholder: str = ""
    aria_label: str = ""
    section_heading: str = ""
    current_value_present: bool = False
    options: list[str] = Field(default_factory=list)


class MappedFieldOut(BaseModel):
    field_id: str
    label: str = ""
    source_key: str | None = None
    value: str = ""
    confidence: float = 0.0
    method: Literal["fuzzy", "ai", "unmapped"] = "unmapped"


class AutofillMapRequest(BaseModel):
    profile_id: int
    page_url: str = ""
    page_title: str = ""
    fields: list[FormFieldIn]


class AutofillMapResponse(BaseModel):
    profile_id: int
    mapped_fields: list[MappedFieldOut]
    fuzzy_matched_count: int
    ai_matched_count: int
    tokens_used: int
    warning: str | None = None


class ExtractedField(BaseModel):
    key: str = Field(description="Normalized snake_case field key.")
    value: str = Field(description="Extracted scalar value.")


class ExtractedProfileSchema(BaseModel):
    document_type: str = Field(description="Document category such as invoice, resume, or vendor_sheet.")
    summary: str = Field(description="One-sentence summary of the document.")
    fields: list[ExtractedField] = Field(description="Key-value fields extracted from the document.")


class FieldKeyMapping(BaseModel):
    field_id: str
    profile_key: str | None = Field(
        default=None, description="Best matching key from the provided profile schema, or null."
    )
    date_format: str | None = Field(
        default=None, description="Optional target format hint such as YYYY-MM-DD."
    )
    confidence: float = Field(ge=0.0, le=1.0, default=0.0)


class FieldMappingBatch(BaseModel):
    mappings: list[FieldKeyMapping]
