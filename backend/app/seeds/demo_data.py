from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import selectinload

from app.db.models import Profile, Workflow, WorkflowStep

_ACME_DEFAULT_DATA: dict[str, str] = {
    "company_name": "Acme Robotics Inc.",
    "contact_email": "billing@acmerobotics.io",
    "invoice_date": "2026-12-12",
    "vendor_tier": "Enterprise",
    "priority_sla": "Priority (12h)",
    "tax_id": "US-94-3829104",
    "agree_terms": "true",
    "notes": "Preferred hardware automation vendor.",
}

_SAUCEDEMO_PROFILE_DATA: dict[str, str] = {
    "username": "standard_user",
    "password": "secret_sauce",
    "first_name": "Jane",
    "last_name": "Doe",
    "postal_code": "94105",
}

_SAUCEDEMO_LOCATORS: dict[int, list[dict[str, str]]] = {
    2: [{"strategy": "css", "value": "[data-test='username']"}, {"strategy": "css", "value": "#user-name"}],
    3: [{"strategy": "css", "value": "[data-test='password']"}, {"strategy": "css", "value": "#password"}],
    4: [{"strategy": "css", "value": "[data-test='login-button']"}, {"strategy": "css", "value": "#login-button"}],
    5: [{"strategy": "css", "value": "[data-test='title']"}, {"strategy": "css", "value": ".title"}],
}

_SAUCEDEMO_STEPS: list[tuple[int, str, str, list[dict[str, str]], str | None, bool]] = [
    (1, "Open SauceDemo", "goto", [], "https://www.saucedemo.com/", False),
    (
        2,
        "Fill Username",
        "fill",
        _SAUCEDEMO_LOCATORS[2],
        "{{profile.username|standard_user}}",
        False,
    ),
    (
        3,
        "Fill Password",
        "fill",
        _SAUCEDEMO_LOCATORS[3],
        "{{profile.password|secret_sauce}}",
        True,
    ),
    (4, "Click Login", "click", _SAUCEDEMO_LOCATORS[4], None, False),
    (5, "Assert Products Title", "assert_text", _SAUCEDEMO_LOCATORS[5], "Products", False),
    (
        6,
        "Add Backpack to Cart",
        "click",
        [
            {"strategy": "css", "value": "[data-test='add-to-cart-sauce-labs-backpack']"},
            {"strategy": "css", "value": "#add-to-cart-sauce-labs-backpack"},
        ],
        None,
        False,
    ),
    (
        7,
        "Assert Cart Badge",
        "assert_text",
        [
            {"strategy": "css", "value": "[data-test='shopping-cart-badge']"},
            {"strategy": "css", "value": ".shopping_cart_badge"},
        ],
        "1",
        False,
    ),
    (
        8,
        "Open Shopping Cart",
        "click",
        [
            {"strategy": "css", "value": "[data-test='shopping-cart-link']"},
            {"strategy": "css", "value": ".shopping_cart_link"},
        ],
        None,
        False,
    ),
    (
        9,
        "Click Checkout",
        "click",
        [{"strategy": "css", "value": "[data-test='checkout']"}, {"strategy": "css", "value": "#checkout"}],
        None,
        False,
    ),
    (
        10,
        "Fill First Name",
        "fill",
        [{"strategy": "css", "value": "[data-test='firstName']"}, {"strategy": "css", "value": "#first-name"}],
        "{{profile.first_name|Jane}}",
        False,
    ),
    (
        11,
        "Fill Last Name",
        "fill",
        [{"strategy": "css", "value": "[data-test='lastName']"}, {"strategy": "css", "value": "#last-name"}],
        "{{profile.last_name|Doe}}",
        False,
    ),
    (
        12,
        "Fill Postal Code",
        "fill",
        [{"strategy": "css", "value": "[data-test='postalCode']"}, {"strategy": "css", "value": "#postal-code"}],
        "{{profile.postal_code|94105}}",
        False,
    ),
    (
        13,
        "Continue to Overview",
        "click",
        [{"strategy": "css", "value": "[data-test='continue']"}, {"strategy": "css", "value": "#continue"}],
        None,
        False,
    ),
    (
        14,
        "Finish Order",
        "click",
        [{"strategy": "css", "value": "[data-test='finish']"}, {"strategy": "css", "value": "#finish"}],
        None,
        False,
    ),
    (
        15,
        "Assert Order Confirmation",
        "assert_text",
        [
            {"strategy": "css", "value": "[data-test='complete-header']"},
            {"strategy": "css", "value": ".complete-header"},
        ],
        "Thank you for your order!",
        False,
    ),
]


async def seed_demo_data(session_factory: async_sessionmaker[AsyncSession]) -> None:
    """Idempotently populate demo profiles and pre-built workflows."""
    async with session_factory() as session:
        existing_profile = await session.scalar(select(Profile.id).limit(1))
        if existing_profile is None:
            session.add_all(
                [
                    Profile(
                        name="Acme Corp — Vendor Invoice Profile",
                        source_type="json",
                        raw_filename="acme_vendor.json",
                        structured_data=dict(_ACME_DEFAULT_DATA),
                    ),
                    Profile(
                        name="Jane Doe — Candidate Profile",
                        source_type="json",
                        raw_filename="jane_doe.json",
                        structured_data={
                            "first_name": "Jane",
                            "last_name": "Doe",
                            "full_name": "Jane Doe",
                            "email": "jane.doe@example.com",
                            "phone": "+1-415-555-0192",
                            "postal_code": "94105",
                            "company_name": "WebPilot Labs",
                        },
                    ),
                    Profile(
                        name="SauceDemo — Swag Labs (standard_user)",
                        source_type="json",
                        raw_filename="saucedemo_login.json",
                        structured_data=dict(_SAUCEDEMO_PROFILE_DATA),
                    ),
                ]
            )
        else:
            await _upgrade_acme_profile(session)
            await _ensure_saucedemo_profile(session)

        existing_wf = await session.scalar(select(Workflow.id).limit(1))
        if existing_wf is None:
            _add_mock_portal_workflow(session)
            _add_the_internet_workflow(session)
            _add_saucedemo_workflow(session)
        else:
            await _upgrade_saucedemo_locators(session)
            await _upgrade_mock_portal_timeouts(session)

        await session.commit()


async def _upgrade_acme_profile(session: AsyncSession) -> None:
    """Ensure seeded Acme vendor profile includes all Mock Portal fields."""
    acme = await session.scalar(
        select(Profile).where(Profile.raw_filename == "acme_vendor.json")
    )
    if acme is None:
        return
    data = dict(acme.structured_data or {})
    changed = False
    for key, val in _ACME_DEFAULT_DATA.items():
        if key not in data:
            data[key] = val
            changed = True
    if changed:
        acme.structured_data = data


async def _ensure_saucedemo_profile(session: AsyncSession) -> None:
    """Ensure existing databases also get the SauceDemo login/checkout profile."""
    existing = await session.scalar(
        select(Profile).where(Profile.raw_filename == "saucedemo_login.json")
    )
    if existing is None:
        session.add(
            Profile(
                name="SauceDemo — Swag Labs (standard_user)",
                source_type="json",
                raw_filename="saucedemo_login.json",
                structured_data=dict(_SAUCEDEMO_PROFILE_DATA),
            )
        )


async def _upgrade_mock_portal_timeouts(session: AsyncSession) -> None:
    """Keep Mock Portal SPA steps aligned with the 4-step wizard and snappy timeouts."""
    wf = await session.scalar(
        select(Workflow)
        .where(Workflow.session_name == "mock_portal")
        .options(selectinload(Workflow.steps))
    )
    if wf is None:
        return
    has_step3 = any(
        any(loc.get("value") == "step3-continue-btn" for loc in (s.locator_chain or []))
        for s in wf.steps
    )
    if not has_step3:
        for step in list(wf.steps):
            if step.step_order >= 8:
                step.step_order += 1
        step8 = next((s for s in wf.steps if s.step_order == 9), None)
        if step8 is not None:
            step8.name = "Continue to Review"
            step8.locator_chain = [{"strategy": "testid", "value": "step3-continue-btn"}]
        wf.steps.append(
            WorkflowStep(
                step_order=8,
                name="Continue to Document Upload",
                action_type="click",
                locator_chain=[{"strategy": "testid", "value": "step2-continue-btn"}],
                timeout_ms=1200,
            )
        )
        wf.description = (
            "Runs 4-step React portal at http://localhost:5174. Switch target_url to "
            "?broken=1 to test compound modal+selector self-healing and 0-token replay."
        )
    for step in wf.steps:
        if 2 <= step.step_order <= 10 and (step.timeout_ms is None or step.timeout_ms > 1200):
            step.timeout_ms = 1200


async def _upgrade_saucedemo_locators(session: AsyncSession) -> None:
    """Upgrade SauceDemo workflow to valid data-test/CSS selectors and full checkout flow."""
    wf = await session.scalar(
        select(Workflow)
        .where(Workflow.session_name == "saucedemo")
        .options(selectinload(Workflow.steps))
    )
    if wf is None:
        return
    by_order = {s.step_order: s for s in wf.steps}
    legacy_step2 = by_order.get(2)
    needs_locator_upgrade = bool(
        legacy_step2 and legacy_step2.locator_chain == [{"strategy": "testid", "value": "username"}]
    )
    needs_checkout_steps = len(wf.steps) < len(_SAUCEDEMO_STEPS)
    if not needs_locator_upgrade and not needs_checkout_steps:
        return

    wf.name = "SauceDemo — Full E-Commerce Checkout"
    wf.description = (
        "Logs in, adds Sauce Labs Backpack to cart, fills checkout details from profile, "
        "and asserts order confirmation at 0 LLM tokens."
    )
    for order, name, action, locators, tmpl, mask in _SAUCEDEMO_STEPS:
        existing = by_order.get(order)
        if existing is not None:
            existing.name = name
            existing.action_type = action
            existing.locator_chain = locators
            existing.input_template = tmpl
            existing.mask_in_logs = mask
        else:
            wf.steps.append(
                WorkflowStep(
                    step_order=order,
                    name=name,
                    action_type=action,
                    locator_chain=locators,
                    input_template=tmpl,
                    mask_in_logs=mask,
                )
            )


def _add_mock_portal_workflow(session: AsyncSession) -> None:
    wf = Workflow(
        name="Mock Portal — Vendor Onboarding (Fault-Injection Demo)",
        description=(
            "Runs 4-step React portal at http://localhost:5174. Switch target_url to "
            "?broken=1 to test compound modal+selector self-healing and 0-token replay."
        ),
        target_url="http://localhost:5174",
        session_name="mock_portal",
    )
    wf_steps = [
        (1, "Open Mock Portal", "goto", [], "http://localhost:5174"),
        (
            2,
            "Fill Company Name",
            "fill",
            [{"strategy": "testid", "value": "company-name-input"}],
            "{{profile.company_name}}",
        ),
        (
            3,
            "Fill Contact Email",
            "fill",
            [{"strategy": "testid", "value": "contact-email-input"}],
            "{{profile.contact_email}}",
        ),
        (
            4,
            "Fill Invoice Date",
            "fill",
            [{"strategy": "testid", "value": "invoice-date-input"}],
            "{{profile.invoice_date}}",
        ),
        (
            5,
            "Fill Tax ID",
            "fill",
            [{"strategy": "testid", "value": "tax-id-input"}],
            "{{profile.tax_id}}",
        ),
        (
            6,
            "Accept Terms",
            "click",
            [{"strategy": "testid", "value": "agree-terms-checkbox"}],
            None,
        ),
        (
            7,
            "Continue to Step 2",
            "click",
            [{"strategy": "testid", "value": "step1-continue-btn"}],
            None,
        ),
        (
            8,
            "Continue to Document Upload",
            "click",
            [{"strategy": "testid", "value": "step2-continue-btn"}],
            None,
        ),
        (
            9,
            "Continue to Review",
            "click",
            [{"strategy": "testid", "value": "step3-continue-btn"}],
            None,
        ),
        (
            10,
            "Submit Onboarding",
            "click",
            [{"strategy": "testid", "value": "submit-portal-btn"}],
            None,
        ),
        (
            11,
            "Assert Receipt",
            "assert_text",
            [{"strategy": "testid", "value": "submission-receipt"}],
            "Submission Confirmed",
        ),
    ]
    wf.steps = [
        WorkflowStep(
            step_order=order,
            name=name,
            action_type=action,
            locator_chain=locators,
            input_template=tmpl,
            timeout_ms=1200 if 2 <= order <= 10 else None,
        )
        for order, name, action, locators, tmpl in wf_steps
    ]
    session.add(wf)


def _add_the_internet_workflow(session: AsyncSession) -> None:
    wf = Workflow(
        name="The Internet — Dynamic Loading & Frames",
        description="Demonstrates dynamic SPA waiting on the-internet.herokuapp.com.",
        target_url="https://the-internet.herokuapp.com/dynamic_loading/2",
        session_name="the_internet",
    )
    wf.steps = [
        WorkflowStep(
            step_order=1,
            name="Open Dynamic Loading",
            action_type="goto",
            locator_chain=[],
            input_template="https://the-internet.herokuapp.com/dynamic_loading/2",
        ),
        WorkflowStep(
            step_order=2,
            name="Click Start",
            action_type="click",
            locator_chain=[{"strategy": "role", "role": "button", "value": "Start"}],
        ),
        WorkflowStep(
            step_order=3,
            name="Assert Hello World",
            action_type="assert_text",
            locator_chain=[{"strategy": "css", "value": "#finish"}],
            input_template="Hello World!",
        ),
    ]
    session.add(wf)


def _add_saucedemo_workflow(session: AsyncSession) -> None:
    wf = Workflow(
        name="SauceDemo — Full E-Commerce Checkout",
        description=(
            "Logs in, adds Sauce Labs Backpack to cart, fills checkout details from profile, "
            "and asserts order confirmation at 0 LLM tokens."
        ),
        target_url="https://www.saucedemo.com/",
        session_name="saucedemo",
    )
    wf.steps = [
        WorkflowStep(
            step_order=order,
            name=name,
            action_type=action,
            locator_chain=locators,
            input_template=tmpl,
            mask_in_logs=mask,
        )
        for order, name, action, locators, tmpl, mask in _SAUCEDEMO_STEPS
    ]
    session.add(wf)
