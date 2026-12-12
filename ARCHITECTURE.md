# WebPilot Architecture & Trade-Offs

## 1. System Overview

WebPilot is a hybrid browser automation and context-aware form autofill monorepo built with **FastAPI**, **async Playwright**, **LangChain (`langchain-google-genai`)**, **React + shadcn/ui**, and a **Chrome Manifest V3** extension. All tunable limits (retry counts, ARIA token budgets, confidence thresholds, timeouts, fuzzy matching threshold, scheduler polling) live in [config.json](config.json), with secrets in `.env`.

```mermaid
flowchart LR
    EXT["Chrome MV3 Side Panel + Content Script"] <-->|"Compact FormField[] / MappedField[]"| API["FastAPI Backend"]
    FE["React Control Plane Dashboard"] <-->|"REST + SSE"| API
    API --> RUN["Playwright Runner (Isolated BrowserContext)"]
    RUN -->|"Happy Path (0 tokens)"| TARGET["Web Portal / Sandboxes"]
    RUN -->|"Failure -> Pruned ARIA"| HEAL["LangChain SelfHealer (Gemini)"]
    HEAL -->|"Persist healed_pre_actions & healed_locator"| DB["SQLite / Artifacts"]
```

---

## 2. DOM / ARIA Pruning Strategy (Low-Token Flow)

Sending raw `outerHTML` from modern SPAs easily exceeds 20,000–100,000 tokens. WebPilot eliminates HTML bloat in two places:

1. **Backend Self-Healing (`backend/app/automation/aria_pruner.py`):**
   - **Container Scoping:** If an unexpected dialog (`[role='dialog'], [aria-modal='true']`) is visible, Playwright snapshots both the active dialog and body via `aria_snapshot()` rather than dumping raw DOM markup.
   - **Interactive Role Filtering:** Only semantic interactive and landmark roles (`button`, `link`, `textbox`, `combobox`, `checkbox`, `radio`, `menuitem`, `tab`, `dialog`, `alert`, `heading`, `listitem`, `option`, `searchbox`, `spinbutton`, `switch`) are retained; decorative `generic`/`presentation`/`none` wrappers are dropped.
   - **Truncation & Hard Budget:** Quoted node labels are truncated to `self_healing.max_aria_label_chars` (`80`), repetitive siblings are capped at `self_healing.max_sibling_items` (`15`), and the serialized snapshot is capped at `self_healing.max_aria_tokens` (`1500` tokens), typically yielding 300–800 tokens (~90–95% reduction vs. raw HTML).
2. **Chrome Extension Inspection (`apps/extension/src/content/inspector.ts`):**
   - Never sends page HTML or layout chrome; extracts only visible form controls (`input`, `textarea`, `select`, `[role="combobox"]`, `[contenteditable="true"]`, including open `shadowRoot`s) into compact `FormField` JSON (`options` capped by `autofill.max_select_options_sent`).
   - **Stage 1 (0 Tokens):** `backend/app/autofill/fuzzy_matcher.py` normalizes field names/labels and matches against profile keys + curated aliases (`fname` → `first_name`, `zip` → `postal_code`, etc.).
   - **Stage 2 (Key-to-Key Only):** Only unmapped fields are sent to `ChatGoogleGenerativeAI.with_structured_output(..., method="json_schema", include_raw=True)`, paired with **profile schema keys and type hints only** (`autofill.send_raw_pii_to_llm: false`). Values are substituted locally in FastAPI.

---

## 3. Deterministic-First vs. AI Self-Healing Lifecycle

1. **Deterministic Replay (`0` LLM tokens):** Each `WorkflowStep` runs learned `healed_pre_actions` (e.g., modal dismissals) followed by `healed_locator` → `locator_chain` inside a fresh `browser.new_context()` loaded with per-session `storage_state`.
2. **Structured LangChain Repair on Failure:** When a step fails and the `CircuitBreaker` permits (`step_repairs < max_step_repairs`, `run_failures < max_run_failures`), `SelfHealer` sends the pruned ARIA snapshot and failed locator to `ChatGoogleGenerativeAI`.
3. **Compound Break Persistence:** `RepairProposal` supports simultaneous `dismiss_locator` + `replacement_locator`. Once verified by immediate retry, WebPilot persists both `healed_pre_actions` and `healed_locator` onto `WorkflowStep` and logs a `RepairEvent` (old/new diff, reasoning, confidence, screenshot, pruned ARIA, token count). Subsequent runs replay deterministically at **0 tokens**.
4. **Circuit Breaker & Human Takeover:** Exceeding `max_step_repairs` or `max_run_failures` captures a failure screenshot, transitions the run to `WAITING_HUMAN`, and awaits operator resolution via the Dashboard (`Retry Step` with optional persisted `override_locator`, `Mark Step Complete & Continue`, or `Abort`).

---

## 4. Controlled Input Injection (`apps/extension/src/content/injector.ts`)

Frameworks like React and Angular override `HTMLInputElement.prototype.value`, causing direct `el.value = "..."` assignments to leave internal component/fiber state unchanged. WebPilot resolves this by:
- Calling `Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)` on the appropriate native prototype (`HTMLInputElement`, `HTMLTextAreaElement`, `HTMLSelectElement`).
- Dispatching `focus`, `InputEvent('input', { bubbles: true, inputType: 'insertText', data })`, `change`, and `blur` so React synthetic events and Angular `ControlValueAccessor` dirty/touched checks fire reliably.
- Normalizing `MM/DD/YYYY` strings to `YYYY-MM-DD` for `<input type="date">`, matching native `<select>` options by value or label text, toggling checkboxes/radios via click state alignment, and clicking open ARIA `[role="combobox"]` triggers to select matching `[role="option"]` nodes.
- Running a debounced `MutationObserver` across multi-step forms to alert the Side Panel when new wizard fields appear.

---

## 5. Security Architecture

- **Credential Storage:** Portal secrets are stored Fernet-encrypted (`WEBPILOT_SECRET_KEY` in `.env`) inside the `secrets` table, resolved only inside Playwright `fill` steps via `{{secret:name}}`, masked (`***`) in execution logs/API responses, and never sent to LangChain/Gemini.
- **Prompt Injection Defense:** Pruned ARIA snapshots are wrapped in `<untrusted_page_snapshot>` delimiters with explicit system instructions treating webpage content as untrusted data. `SelfHealer` rejects repairs below `min_repair_confidence` or containing `javascript:` URIs / URLs outside `automation.allowed_origins`.
- **Path-Safe Artifacts & Minimal Extension Permissions:** `ArtifactStore` enforces `Path.resolve().is_relative_to(root_dir)` on all file reads/writes, and `apps/extension/manifest.json` restricts `host_permissions` to localhost and configured sandboxes plus `activeTab`.
