from __future__ import annotations

import difflib
import re
from typing import Any

from app.schemas.autofill import FormFieldIn, MappedFieldOut

_ALIASES: dict[str, str] = {
    "fname": "first_name",
    "firstname": "first_name",
    "givenname": "first_name",
    "lname": "last_name",
    "lastname": "last_name",
    "surname": "last_name",
    "familyname": "last_name",
    "fullname": "full_name",
    "email": "email",
    "mail": "email",
    "workemail": "email",
    "contactemail": "contact_email",
    "phone": "phone",
    "phonenumber": "phone",
    "mobile": "phone",
    "tel": "phone",
    "zip": "postal_code",
    "zipcode": "postal_code",
    "postal": "postal_code",
    "postalcode": "postal_code",
    "company": "company_name",
    "companyname": "company_name",
    "organization": "company_name",
    "orgname": "company_name",
    "organizationlegalname": "company_name",
    "billingcontactemail": "contact_email",
    "invno": "invoice_number",
    "invoiceno": "invoice_number",
    "invoicenumber": "invoice_number",
    "invoicedate": "invoice_date",
    "statementdate": "invoice_date",
    "taxid": "tax_id",
    "federaltaxidein": "tax_id",
    "ein": "tax_id",
    "vat": "tax_id",
    "vendortier": "vendor_tier",
    "prioritysla": "priority_sla",
    "sla": "priority_sla",
    "agreeterms": "agree_terms",
    "iconfirmvendoronboardingdetailsareaccurate": "agree_terms",
    "notes": "notes",
    "routingnotes": "notes",
    "billinginstructions": "notes",
    "user": "username",
    "userid": "username",
    "username": "username",
    "login": "username",
    "accountname": "username",
    "pass": "password",
    "pwd": "password",
    "passcode": "password",
    "password": "password",
}

_SECONDARY_ALIASES: dict[str, str] = {
    "contactemail": "email",
    "billingcontactemail": "email",
    "workemail": "email",
    "email": "contact_email",
}


def _normalize(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def _canonical_alias(norm: str) -> str:
    return _ALIASES.get(norm, norm)


def fuzzy_match_fields(
    fields: list[FormFieldIn],
    profile_data: dict[str, Any],
    threshold: float,
) -> tuple[list[MappedFieldOut], list[FormFieldIn]]:
    """Stage-1 deterministic & fuzzy field matching (0 LLM tokens)."""
    normalized_profile: dict[str, tuple[str, str]] = {}
    for key, val in profile_data.items():
        if key.startswith("_") or val in (None, ""):
            continue
        norm_k = _normalize(key)
        canonical_k = _canonical_alias(norm_k)
        normalized_profile[norm_k] = (key, str(val))
        normalized_profile.setdefault(canonical_k, (key, str(val)))

    matched: list[MappedFieldOut] = []
    unmapped: list[FormFieldIn] = []

    for field in fields:
        candidates = [
            _normalize(c)
            for c in (field.name, field.id, field.label, field.aria_label, field.placeholder)
            if c
        ]
        best_key: str | None = None
        best_val = ""
        best_score = 0.0

        for cand in candidates:
            canon = _canonical_alias(cand)
            if cand in normalized_profile:
                best_key, best_val = normalized_profile[cand]
                best_score = 1.0
                break
            if canon in normalized_profile:
                best_key, best_val = normalized_profile[canon]
                best_score = 0.96
                break
            secondary = _SECONDARY_ALIASES.get(cand) or _SECONDARY_ALIASES.get(canon)
            if secondary and _normalize(secondary) in normalized_profile:
                best_key, best_val = normalized_profile[_normalize(secondary)]
                best_score = 0.92
                break
            for p_norm, (orig_key, orig_val) in normalized_profile.items():
                score = difflib.SequenceMatcher(None, canon, p_norm).ratio()
                if score > best_score:
                    best_score = score
                    best_key = orig_key
                    best_val = orig_val

        display_label = field.label or field.aria_label or field.name or field.id or field.field_id
        if best_key is not None and best_score >= threshold:
            matched.append(
                MappedFieldOut(
                    field_id=field.field_id,
                    label=display_label,
                    source_key=best_key,
                    value=best_val,
                    confidence=round(best_score, 2),
                    method="fuzzy",
                )
            )
        else:
            unmapped.append(field)

    return matched, unmapped
