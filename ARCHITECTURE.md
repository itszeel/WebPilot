# WebPilot Architecture & Trade-Offs

This document explains how **WebPilot** is built, how it keeps AI token usage minimal, how self-healing works when websites change, how the Chrome extension fills modern forms, and what security rules protect user data.

---

## 1. System Overview

Purely scripted browser bots break whenever a web page changes a button ID or layout, while purely AI-driven browser agents are too slow and expensive for free-tier API limits. **WebPilot** uses a **deterministic-first, AI-fallback** architecture:

- **Normal runs cost 0 AI tokens.** Workflows run directly with Playwright using saved selectors, and extension autofill matches fields locally first.
- **AI only wakes up when needed.** Gemini (via LangChain `langchain-google-genai`) is called only to repair a broken step or map unfamiliar form fields.
- **Fixes are saved and reused.** Repaired locators, learned modal dismissals, and AI field mappings are stored in SQLite so future runs replay at **0 tokens**.

```mermaid
flowchart LR
    EXT["Chrome MV3 Extension\n(Side Panel + Content Script)"] <-->|"Compact FormField[] / MappedField[]"| API["FastAPI Backend\n(:8000)"]
    FE["React Control Plane\n(:5173)"] <-->|"REST + SSE Live Updates"| API
    API --> RUN["Playwright Runner\n(Isolated BrowserContext)"]
    RUN -->|"Normal Run (0 tokens)"| TARGET["Target Website / Mock Portal\n(:5174)"]
    RUN -->|"Step Fails -> Pruned ARIA"| HEAL["LangChain SelfHealer\n(Gemini)"]
    HEAL -->|"Save healed_pre_actions & healed_locator"| DB["SQLite (9 tables) + Artifacts"]
    API -->|"Stage-1 Fuzzy -> Cache -> Stage-2 AI"| DB
```

All runtime limits (timeouts, retry counts, ARIA token budgets, confidence cutoffs, fuzzy match thresholds, allowed origins, and scheduler intervals) live in [config.json](config.json). Secret keys live in `.env`.

---

## 2. Database & Storage Design

WebPilot uses async SQLAlchemy with SQLite (`backend/webpilot.db`, swappable via `DATABASE_URL`) across **9 tables** ([models.py](backend/app/db/models.py)):

| Table | Purpose |
| :--- | :--- |
| `profiles` | Parsed user/vendor data (`json`, `csv`, or `pdf` extracted once) |
| `secrets` | Fernet-encrypted portal credentials (`{{secret:name}}`) |
| `workflows` | Target URL, browser `session_name`, cron schedule, and breaker overrides |
| `workflow_steps` | Ordered steps with `locator_chain`, `healed_pre_actions`, `healed_locator`, and `input_template` |
| `workflow_runs` | Execution history (`PENDING`, `RUNNING`, `WAITING_HUMAN`, `COMPLETED`, `FAILED`, `ABORTED`) |
| `step_executions` | Per-step timing, status (`SUCCESS`, `HEALED`, `FAILED`, `PAUSED`, `SKIPPED`), and screenshot path |
| `repair_events` | Audit trail of AI or human fixes (old vs. new locator, reasoning, confidence, tokens, pruned ARIA) |
| `autofill_logs` | History of extension inspections, local vs. AI counts, and injected field counts |
| `field_mapping_cache` | Persistent Stage-2 LLM mapping cache (by profile schema + field signature) |

Each workflow run executes inside a fresh Playwright `browser.new_context()`, loading and saving cookies/localStorage in `backend/artifacts/sessions/<session_name>.json` so parallel jobs never leak sessions or cookies into each other.

---

## 3. How We Keep AI Token Usage Low

Sending raw HTML (`outerHTML`) from a modern React app can easily consume 20,000–100,000 tokens per call. WebPilot avoids raw HTML everywhere:

### A. Backend ARIA Snapshot Pruning (`backend/app/automation/aria_pruner.py`)
When a Playwright step fails, WebPilot captures Playwright's semantic accessibility tree (`aria_snapshot()`) instead of raw HTML, then shrinks it in three steps:
1. **Container Scoping:** If a blocking dialog (`[role='dialog'], [aria-modal='true']`) is open, both the dialog and body snapshots are captured so the AI sees the popup dismiss button.
2. **Role Filtering:** Keeps only interactive and structural roles (`button`, `link`, `textbox`, `combobox`, `checkbox`, `radio`, `menuitem`, `tab`, `dialog`, `alert`, `heading`, `listitem`, `option`, `searchbox`, `spinbutton`, `switch`), stripping layout wrappers.
3. **Budget Caps:** Truncates long labels to `self_healing.max_aria_label_chars` (`80`), limits repetitive sibling lists to `self_healing.max_sibling_items` (`15`), and stops at `self_healing.max_aria_tokens` (`1500` tokens).

### B. Extension Form Inspection & 0-Token Repeat Cache
1. **Compact Schema Only (`apps/extension/src/content/inspector.ts`):** Sends only visible form controls (`input`, `textarea`, `select`, `[role="combobox"]`, `[contenteditable="true"]`, including open `shadowRoot`s) as small JSON objects (`field_id`, `tag`, `input_type`, `name`, `id`, `label`, `placeholder`, `aria_label`, `section_heading`, and capped `options`).
2. **Stage-1 Local Fuzzy Matching (`backend/app/autofill/fuzzy_matcher.py`):** Normalizes names/labels and matches against profile keys, curated aliases (`fname` → `first_name`, `zip` → `postal_code`, `user-name` → `username`), and `difflib.SequenceMatcher` (cutoff `0.82`). File inputs (`input[type="file"]`) skip the LLM completely.
3. **Stage-2 Key-Only AI + Persistent Cache (`backend/app/autofill/ai_mapper.py`):**
   - Only fields left unmapped after Stage 1 are checked against `field_mapping_cache` (hashed by `profile_id`, sorted profile schema key/type signature, and field metadata—including cached `null` negative matches).
   - Only truly unseen fields are sent to Gemini with **profile key names and type hints only** (`autofill.send_raw_pii_to_llm: false`).
   - Subsequent clicks on **Inspect Active Form** hit the SQLite cache and use **0 LLM tokens**. Updating or deleting a profile automatically invalidates its cache entries.

---

## 4. Automation Lifecycle: Normal Run, Self-Healing & Human Takeover

```mermaid
flowchart TD
    S["Run Step: Try healed_pre_actions -> healed_locator -> locator_chain"] -->|"Succeeds"| OK["Log SUCCESS (0 tokens) -> Next Step"]
    S -->|"Fails"| CB{"Circuit Breaker:\nrepairs < max_step_repairs\n& failures < max_run_failures?"}
    CB -->|"Yes"| ARIA["Prune ARIA Snapshot -> LangChain Gemini SelfHealer"]
    ARIA -->|"Accepted & Confidence >= 0.65"| EXEC["Dismiss modal (if any) & retry locator"]
    EXEC -->|"Modal hid renamed control (Phase 2)"| ARIA2["Re-snapshot revealed form -> Phase 2 Locator Repair"]
    ARIA2 -->|"Verified"| SAVE["Save healed_pre_actions + healed_locator\nLog RepairEvent (HEALED)"]
    EXEC -->|"Verified"| SAVE
    SAVE --> OK
    CB -->|"No (Tripped)"| PAUSE["Capture Screenshot -> Status: WAITING_HUMAN"]
    ARIA -->|"Rejected / Retry Failed"| CB
    PAUSE --> HUMAN["Operator in Dashboard:\nRetry (with optional override) / Mark Complete / Abort"]
```

- **Compound & Two-Phase Repair:** If an unexpected modal covers the form (such as `?broken=1` in the Mock Portal), `SelfHealer` can dismiss the modal and either apply a replacement locator immediately or run a Phase-2 snapshot on the newly revealed form. Both `healed_pre_actions` and `healed_locator` are saved to the step so future runs replay at **0 tokens**.
- **Human Takeover (`WAITING_HUMAN`):** When a page breaks beyond repair (such as `?broken=2`), the circuit breaker pauses execution, saves a failure screenshot, and waits for an operator to intervene from the Dashboard without losing run context.

---

## 5. How the Chrome Extension Fills Modern Forms

### Controlled React / Angular Input Injection (`apps/extension/src/content/injector.ts`)
Modern frameworks override `.value` on inputs, so setting `el.value = "..."` alone leaves React/Angular internal state empty. The content script handles every control type reliably:
- **Text, Email, Textarea, Date:** Calls the native DOM prototype setter (`Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)`) and dispatches `focus`, `InputEvent('input')`, `change`, and `blur`. Date strings like `MM/DD/YYYY` are normalized to `YYYY-MM-DD`.
- **Selects, Comboboxes & Checkboxes:** Matches `<select>` options by value or visible text, clicks open custom `[role="combobox"]` triggers to select matching `[role="option"]` items, and aligns checkbox/radio state via click.
- **File Uploads (`<input type="file">`):** Uses `DataTransfer` (`dt.items.add(new File(...))`, `el.files = dt.files`) + `input`/`change` events to attach either an auto-staged JSON document from the active profile or a local file chosen in the side panel.

### Multi-Step Wizard Sync & Site Awareness (`inspector.ts` + `App.tsx`)
- **Form Fingerprinting:** `observeStepChanges` watches DOM mutations and URL changes using a fingerprint of visible field signatures and page headings (not just field count), sending `STEP_FIELDS_CHANGED` when a wizard moves to the next step.
- **Auto-Sync Without Reopening:** The Side Panel automatically re-inspects on step transitions, active tab changes, and profile switches.
- **Per-Site Defaults & Password Protection:** Remembers selected profiles per hostname (automatically defaulting `saucedemo.com` to the Swag Labs profile), masks `password` inputs in the Side Panel with a reveal toggle, and redacts password values (`***`) in autofill audit logs.

---

## 6. Security & Safety Guardrails

- **Encrypted Credentials:** Secrets stored in `secrets` are encrypted with Fernet (`WEBPILOT_SECRET_KEY` in `.env`), decrypted only in memory during Playwright execution, masked (`***`) in execution logs/UI responses, and never sent to Gemini.
- **Prompt Injection Defense:** External page snapshots are wrapped in `<untrusted_page_snapshot>` tags with system instructions treating all page text strictly as data. Repairs are schema-validated via LangChain `.with_structured_output(..., method="json_schema")`, checked against `min_repair_confidence` (`0.65`), and rejected if they contain `javascript:` URIs or URLs outside `automation.allowed_origins`.
- **Path-Safe Artifacts:** `ArtifactStore` enforces `Path.resolve().is_relative_to(root_dir)` on all screenshot, download, upload, and session file paths to block path traversal (`../`).
- **Minimal Extension Permissions:** `apps/extension/manifest.json` restricts `host_permissions` to localhost and target sandboxes plus `activeTab` for user-triggered inspection.

---

## 7. Key Design Trade-Offs

| Decision | Alternative Considered | Why We Chose This |
| :--- | :--- | :--- |
| **JSON Workflow Editor + Timeline Inspector** | Drag-and-drop visual workflow builder | Faster to iterate, inspect exact fallback chains, and debug self-healing diffs |
| **ARIA Snapshot Pruning** | Raw HTML DOM or vision screenshots per step | ~90–95% fewer tokens, faster repair latency, works cleanly on free-tier Gemini limits |
| **SQLite + Local Artifacts by Default** | Requiring Postgres + S3 locally | Zero-config local startup while keeping SQLAlchemy and `ArtifactStore` swappable |
| **Stage-1 Fuzzy + Cached Stage-2 Key-Only LLM** | Sending form values to LLM on every inspect | Protects PII (`send_raw_pii_to_llm: false`) and reduces repeat inspections to 0 tokens |
| **`{{profile.key\|fallback}}` Templates** | Hardcoded workflow values only | Lets one workflow run dynamically with a selected profile while still succeeding on scheduled runs |
