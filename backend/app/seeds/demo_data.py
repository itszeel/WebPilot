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

_SAUCEDEMO_LOCATORS: dict[int, list[dict[str, str]]] = {
    2: [{"strategy": "css", "value": "[data-test='username']"}, {"strategy": "css", "value": "#user-name"}],
    3: [{"strategy": "css", "value": "[data-test='password']"}, {"strategy": "css", "value": "#password"}],
    4: [{"strategy": "css", "value": "[data-test='login-button']"}, {"strategy": "css", "value": "#login-button"}],
    5: [{"strategy": "css", "value": "[data-test='title']"}, {"strategy": "css", "value": ".title"}],
}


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
                ]
            )
        else:
            await _upgrade_acme_profile(session)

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
    """Upgrade legacy SauceDemo `testid` selectors (data-testid) to data-test/CSS."""
    wf = await session.scalar(
        select(Workflow)
        .where(Workflow.session_name == "saucedemo")
        .options(selectinload(Workflow.steps))
    )
    if wf is None:
        return
    legacy_step2 = next((s for s in wf.steps if s.step_order == 2), None)
    if legacy_step2 and legacy_step2.locator_chain == [{"strategy": "testid", "value": "username"}]:
        for step in wf.steps:
            if step.step_order in _SAUCEDEMO_LOCATORS:
                step.locator_chain = _SAUCEDEMO_LOCATORS[step.step_order]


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
        name="SauceDemo — Login & Inventory Check",
        description="Demonstrates deterministic login and inventory verification on saucedemo.com.",
        target_url="https://www.saucedemo.com/",
        session_name="saucedemo",
    )
    wf.steps = [
        WorkflowStep(
            step_order=1,
            name="Open SauceDemo",
            action_type="goto",
            locator_chain=[],
            input_template="https://www.saucedemo.com/",
        ),
        WorkflowStep(
            step_order=2,
            name="Fill Username",
            action_type="fill",
            locator_chain=_SAUCEDEMO_LOCATORS[2],
            input_template="standard_user",
        ),
        WorkflowStep(
            step_order=3,
            name="Fill Password",
            action_type="fill",
            locator_chain=_SAUCEDEMO_LOCATORS[3],
            input_template="secret_sauce",
            mask_in_logs=True,
        ),
        WorkflowStep(
            step_order=4,
            name="Click Login",
            action_type="click",
            locator_chain=_SAUCEDEMO_LOCATORS[4],
        ),
        WorkflowStep(
            step_order=5,
            name="Assert Products Title",
            action_type="assert_text",
            locator_chain=_SAUCEDEMO_LOCATORS[5],
            input_template="Products",
        ),
    ]
    session.add(wf)
