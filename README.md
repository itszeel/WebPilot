# WebPilot

**WebPilot** is a browser automation and smart form-filling system. It combines two tools that work together:

1. **Resilient Workflow Automation (Backend + Dashboard):** Runs multi-step browser tasks in Playwright using saved selectors (0 AI cost when nothing changes). If a website changes a button ID or pops up an unexpected modal, an AI repair assistant (Gemini via LangChain) fixes the step once, saves the fix, and replays future runs at **0 tokens**.
2. **Context-Aware Chrome Extension (Side Panel):** Reads the fields on any open web form, matches them locally against your saved profiles (0 tokens first), caches any AI mappings so repeat clicks cost **0 tokens**, lets you review/edit values (and attach documents), and cleanly fills modern React/Angular forms—even across multi-step wizards.

---

## Project Structure

```text
WebPilot/
├── backend/                 # FastAPI server, Playwright runner, LangChain AI healer & autofill mapper
│   ├── app/
│   │   ├── api/             # REST + SSE endpoints (/api/workflows, /api/profiles, /api/secrets, /api/autofill)
│   │   ├── automation/      # Playwright runner, ARIA pruner, AI self-healer, circuit breaker, scheduler
│   │   ├── autofill/        # Stage-1 fuzzy matcher, Stage-2 cached AI mapper, PDF/CSV/JSON parser
│   │   ├── db/              # Async SQLAlchemy models & SQLite database setup
│   │   ├── llm/             # LangChain Gemini client factory & prompt builders
│   │   ├── security/        # Fernet encryption for secrets & log masking
│   │   ├── seeds/           # Pre-loaded demo profiles & workflows
│   │   └── storage/         # Path-safe screenshot, download, and browser session storage
│   ├── tests/               # Pytest unit, API, extension DOM, and Playwright E2E tests
│   └── artifacts/           # Saved screenshots, downloaded files, and browser login sessions
├── apps/
│   ├── frontend/            # Control Plane Dashboard (React + Vite, port 5173)
│   ├── mock-portal/         # 4-step Vendor Onboarding sandbox with fault modes (React + Vite, port 5174)
│   └── extension/           # Chrome Manifest V3 Side Panel extension
├── packages/shared/         # Shared TypeScript interfaces and theme styles
├── config.json              # All runtime settings (LLM model, timeouts, retry limits, allowed origins)
├── .env.example             # Template for secret environment variables
├── ARCHITECTURE.md          # Detailed system design, pruning strategy, and security trade-offs
└── README.md                # This setup and run guide
```

---

## Prerequisites

Make sure you have these installed on your machine:

- **Node.js** `22+` and **`pnpm`**
- **Python** `3.12+` and **`uv`** (`curl -LsSf https://astral.sh/uv/install.sh | sh`)
- **Google Chrome** (to load and use the Chrome extension)
- **A Gemini API Key** (`GOOGLE_API_KEY`) for AI self-healing, PDF profile extraction, and Stage-2 field mapping

---

## First-Time Setup

### 1. Install JavaScript dependencies
From the repository root (`WebPilot/`):

```bash
pnpm install
```

### 2. Install Python dependencies and Playwright Chromium
```bash
cd backend
uv sync
uv run playwright install chromium
cd ..
```

### 3. Configure environment secrets (`.env`)
Copy `.env.example` to `.env` in the project root:

```bash
cp .env.example .env
```

Generate a Fernet encryption key (used to encrypt saved portal passwords in SQLite):

```bash
cd backend && uv run python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())" && cd ..
```

Open `.env` and fill in your values:

```env
GOOGLE_API_KEY=your_actual_gemini_api_key
WEBPILOT_SECRET_KEY=paste_the_generated_fernet_key_here
DATABASE_URL=sqlite+aiosqlite:///./webpilot.db
WEBPILOT_CONFIG_PATH=../config.json
```

### 4. Build the Mock Portal and Chrome Extension
```bash
pnpm --filter mock-portal build
pnpm --filter extension build
```

---

## How to Run the Project

You can run the backend, dashboard, and mock portal in separate terminals (or run frontend + mock portal together):

### Terminal 1 — Start the FastAPI Backend (`http://127.0.0.1:8000`)
```bash
pnpm dev:backend
```
On startup, the backend automatically:
- Creates the SQLite tables (`backend/webpilot.db`).
- Seeds 3 demo profiles (**Acme Corp**, **Jane Doe**, **SauceDemo — Swag Labs**).
- Seeds 3 demo workflows (**Mock Portal**, **The Internet**, **SauceDemo**).

### Terminal 2 — Start the Dashboard & Mock Portal
```bash
pnpm dev
```
This starts:
- **Control Plane Dashboard:** `http://localhost:5173`
- **Mock Vendor Onboarding Portal:** `http://localhost:5174`

*(Or start them separately with `pnpm dev:frontend` and `pnpm dev:mock`.)*

### Load the Chrome Extension in Chrome
1. Make sure the extension is built: `pnpm --filter extension build` (or run `pnpm dev:extension` to auto-rebuild on edits).
2. Open Chrome and go to `chrome://extensions`.
3. Turn **Developer mode** ON (top right).
4. Click **Load unpacked** and select the folder `apps/extension/dist`.
5. Click the **WebPilot Autofill** toolbar icon (or pin it) to open the **Side Panel**.

---

## Configuration (`config.json`)

All behavior limits are stored in [config.json](config.json) instead of being hardcoded:

| Section | Key | Default | What it controls |
| :--- | :--- | :--- | :--- |
| `llm` | `provider` / `model` | `google_genai` / `gemini-3.5-flash-lite` | Which LangChain LLM model is used for healing, PDF parsing, and mapping |
| `llm` | `temperature` / `request_timeout_sec` / `max_llm_retries` | `0.0` / `20` / `2` | Deterministic output, timeout, and retry limit |
| `automation` | `headless` | `false` | `false` opens a visible Chromium window during runs; `true` runs invisibly |
| `automation` | `default_step_timeout_ms` | `8000` | Max wait per step before timing out |
| `automation` | `max_concurrent_runs` | `3` | Max overlapping runs allowed by the scheduler |
| `automation` | `allowed_origins` | localhost, `the-internet`, `saucedemo`, `owasp-juice.shop` | Allowed domains for URL overrides and AI-proposed locators |
| `self_healing` | `max_step_repairs` / `max_run_failures` | `2` / `3` | Circuit breaker limits before pausing for human takeover (`WAITING_HUMAN`) |
| `self_healing` | `min_repair_confidence` | `0.65` | Minimum AI confidence required to accept a repaired locator |
| `self_healing` | `max_aria_tokens` / `max_aria_label_chars` / `max_sibling_items` | `1500` / `80` / `15` | Keeps ARIA snapshots compact and within free-tier token limits |
| `autofill` | `fuzzy_match_threshold` | `0.82` | Similarity cutoff for 0-token local matching |
| `autofill` | `max_select_options_sent` | `30` | Maximum `<select>` options sent when Stage-2 AI runs |
| `autofill` | `send_raw_pii_to_llm` | `false` | Sends only profile key names & types (never actual PII values) to Gemini |
| `scheduler` | `enabled` / `poll_interval_sec` | `true` / `15` | Background cron scheduler polling interval |

> **Tip:** If you add a workflow for a new external website, add its origin (for example `"https://example.com"`) to `automation.allowed_origins` in [config.json](config.json) and restart the backend.

---

## Demo Walkthroughs

### 1. Mock Portal — Self-Healing & Human Takeover (`http://localhost:5174`)
Open the Dashboard (`http://localhost:5173`), select **Mock Portal — Vendor Onboarding (Fault-Injection Demo)**, and use the three run buttons:
1. **Run Normal:** Completes all 11 steps cleanly at **0 AI tokens**.
2. **Test Self-Heal (`?broken=1`):** Opens the portal with a blocking popup modal and renamed field IDs/labels. WebPilot uses pruned ARIA to dismiss the modal and repair broken selectors, saves `healed_pre_actions` and `healed_locator` to the database, and finishes the run. Running `?broken=1` again replays at **0 tokens**.
3. **Test Takeover (`?broken=2`):** Opens a maintenance screen where no form exists. The circuit breaker trips and pauses the run as `WAITING_HUMAN`, capturing a failure screenshot. From the Dashboard Run Inspector you can **Retry Step** (with an optional override locator), **Mark Step Complete**, or **Abort**.

### 2. SauceDemo — Full E-Commerce Checkout (`https://www.saucedemo.com/`)
1. In the Dashboard, select **SauceDemo — Full E-Commerce Checkout** (it auto-selects the **SauceDemo — Swag Labs (`standard_user`)** profile).
2. Click **Run Workflow** — Playwright logs in, verifies `Products`, adds the Backpack to cart, opens the cart, proceeds to checkout, fills First Name / Last Name / Postal Code, completes the order, and verifies `"Thank you for your order!"` at **0 AI tokens**.

### 3. The Internet — Dynamic Loading (`https://the-internet.herokuapp.com/dynamic_loading/2`)
Select **The Internet — Dynamic Loading & Frames** and click **Run Workflow** to verify dynamic SPA waiting and text assertion (`Hello World!`).

### 4. Chrome Extension — Multi-Step Autofill & Document Attachment
1. Open `http://localhost:5174/` (a 4-step wizard: **1. Details → 2. Compliance → 3. Documents → 4. Review**).
2. Open the WebPilot Side Panel, choose **Acme Corp — Vendor Invoice Profile**, and click **Inspect Active Form**.
3. Review the matched fields (`0 tok` local match) and click **Inject Selected Fields** — this fills text, email, date, native `<select>`, custom ARIA combobox, and checkbox inputs.
4. Click **Continue to Step 2** on the web page — the extension automatically detects the step change and syncs Step 2 (`Routing & Billing Notes`) without closing/reopening the side panel.
5. Click **Continue to Document Upload** — Step 3 shows a drag-and-drop upload zone; the extension automatically stages the active profile's JSON document (or lets you pick any local PDF/CSV/JSON/image) and attaches it directly into `<input type="file">`.
6. Try opening `https://www.saucedemo.com/` — the extension auto-selects **SauceDemo — Swag Labs (`standard_user`)**, masks the password field with a show/hide toggle, and fills login and checkout steps at **0 tokens**.

---

## Managing Workflows, Profiles, and Secrets

- **Profiles (Data & Vault tab):** Upload `.json`, `.csv` (parsed locally at 0 tokens), or `.pdf` (parsed once with PyMuPDF + Gemini into structured key-value fields), or edit fields inline.
- **Secrets (Data & Vault tab):** Store encrypted credentials (for example `portal_password`) and reference them in workflow steps as `{{secret:portal_password}}`. Values are decrypted only during execution and masked (`***`) in logs.
- **New Workflows (Automations tab):** Click **New Workflow** in the top bar to define steps in JSON using `{{profile.field_name}}` (or `{{profile.field_name|fallback}}`) and `{{secret:secret_name}}`, then optionally enable a cron schedule (`*/15 * * * *`).

---

## Running Tests & Code Checks

### Backend (`ruff` + `pytest`)
Run from `backend/`:

```bash
cd backend
uv run ruff check app tests
uv run pytest -v
```

*(Note: `test_e2e_mock_portal.py` and `test_extension_dom.py` test against the compiled `apps/mock-portal/dist` and `apps/extension/dist` bundles, so rebuild those two apps if you changed their source code.)*

### Frontend, Mock Portal & Extension (`tsc` + `vite build` + `oxlint`)
Run from the repository root:

```bash
pnpm --filter frontend build && pnpm --filter frontend lint
pnpm --filter mock-portal build && pnpm --filter mock-portal lint
pnpm --filter extension build && pnpm --filter extension lint
```
