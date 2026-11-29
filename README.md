# Smart Closet MVP

A mobile-first web application designed to prevent impulse clothing buys by comparing store items against your existing wardrobe using AI vision.

## Live Demo & Deployment

- **Live Frontend (Netlify):** https://smartclosetmvp.netlify.app/
- **Live Backend API (Render):** https://smart-closet-backend-72xx.onrender.com
  _(Note: Render's free tier spins down after inactivity, so the first request may take ~50s to wake up.)_

**Definition of "Done":** Smart Closet MVP is done when a user can save photos of clothes with automatic AI tags, compare a store item against their wardrobe across cut, material, and color with honest empty/error states, and verify all logic with ≥ 80% automated test coverage.

---

## 1. What this is

The smallest version that actually solves the problem is a web app where the user can save photos of their clothes (auto-tagged by an AI Vision API) and upload a photo of a new item while shopping to instantly see if they already own something similar. It is built for people with full closets who want more structure, save money, and avoid buying duplicate or nearly identical clothes.

### Core Tasks & Backlog Status

**P0 — Core MVP (Must-Have):**

- **Task 1: Wardrobe capture (Local storage)** — _Done._ Users can upload or take a photo of a clothing item, stored locally with metadata (title, note, tags).
- **Task 3: "Do I own this?" shopping upload** — _Done._ Photograph or upload a new item while in a store and submit it for visual comparison.
- **Task 5: AI visual comparison & reason generation** — _Done._ Sends the new photo alongside closet photos to Gemini Vision to evaluate differences in cut, material, and color.
- **Task 6: Detailed results display** — _Done._ Displays the shopping item alongside matching wardrobe items with clear textual explanations.

**P1 — Important Enhancements:**

- **Task 2: Auto-tagging & category extraction** — _Implemented (Google Gemini, `gemini-3.5-flash`)._ Extracts category, sub-type, and color tags when saving an item.
- **Task 7: Wardrobe gallery & deletion** — _Partially done._ The 2-column wardrobe gallery is live; item deletion is not implemented yet.
- **Task 8: Edge cases & fallback handling** — _Done._ Handles empty wardrobes, unsupported file formats (415), 0-byte/oversized files (400/413), and API timeouts without crashing.

_(Note: **Task 4** from the initial Week 2 draft—category-based candidate pre-filtering—was intentionally omitted from the MVP because comparing all saved closet photos in a single request removes the need for a separate filtering pipeline.)_

---

## Architecture & Project Structure

### System Flow

```mermaid
flowchart LR
    User["Browser / Phone Camera"]

    subgraph Local["Local development (./run.sh)"]
        FEL["Frontend (React 19 + Vite, :5173)"]
        BEL["Backend (Express 5 + Multer, :3000)"]
        FEL -- "/api & /uploads (Vite proxy)" --> BEL
    end

    subgraph Prod["Production (split deployment)"]
        FEP["Frontend (Netlify, static Vite build)"]
        BEP["Backend (Render, Express 5)"]
        FEP -- "HTTPS to VITE_API_URL (CORS allowed via FRONTEND_URL)" --> BEP
    end

    User --> FEL
    User --> FEP
    BEL & BEP -- "Read / Atomic Write" --> Store["Disk storage (uploads/ + wardrobe.json)"]
    BEL & BEP -- "Compare & Tag (gemini-3.5-flash)" --> AI["Google Gemini API"]
```

### Repository Layout

```text
smart_closet_mvp/
├── frontend/                  # React 19 + Vite UI (port 5173)
│   └── src/App.jsx            # Shopping comparison form, wardrobe upload & 2-column gallery
├── backend/                   # Express 5 REST API (port 3000, decoupled from frontend)
│   ├── index.js               # Composition root (loads .env, initializes store & AI clients)
│   ├── app.js                 # Routes: GET /api/wardrobe, POST /api/wardrobe, POST /api/check
│   ├── validator.js           # File extension & MIME allow-list checks
│   ├── wardrobeStore.js       # Queued, atomic JSON persistence + image file storage
│   ├── tagger.js              # Optional AI auto-tagging upon saving (gemini-3.5-flash, thinkingBudget: 0, 15s timeout)
│   ├── geminiMatcher.js       # Visual comparison via gemini-3.5-flash (thinkingBudget: 0, 45s timeout)
│   ├── *.test.js              # 55 Vitest tests (~98.3% line coverage)
│   ├── data/                  # Local wardrobe.json (gitignored)
│   └── uploads/               # Saved garment photos (gitignored)
├── docs/                      # Architecture Decision Records (ADRs), specs & API contracts
├── run.sh                     # Installs frontend/backend deps and starts both servers
└── package.json               # Root test runner scripts (Vitest & coverage)
```

### API Endpoints

| Method | Endpoint        | Purpose                                                    |
| :----- | :-------------- | :--------------------------------------------------------- |
| `GET`  | `/api/health`   | Health check returning `{ "status": "ok" }`                |
| `GET`  | `/api/wardrobe` | Returns all saved wardrobe items (newest first)            |
| `POST` | `/api/wardrobe` | Validates & saves a garment photo (`multipart/form-data`)  |
| `POST` | `/api/check`    | Compares a shopping photo against all saved wardrobe items |

---

## 2. Before you start

To run this project on your machine, you need:

- **Node.js** (v22 or higher) and **npm** (v9 or higher)
- **Git** and a **Bash-compatible terminal** (Linux/macOS terminal, or **Git Bash / WSL** on Windows)
- A **Google Gemini API Key** (`GEMINI_API_KEY`, from Google AI Studio) for both the visual clothing comparison (`POST /api/check`) and automatic AI tagging upon saving (`POST /api/wardrobe`). Without it, both AI features are disabled, but saving still works normally (items get `aiTags: null`).
- **Deployment-only environment variables** (not needed for local development):
  - `VITE_API_URL` — set on the frontend host (Netlify) at build time to the backend URL, without a trailing slash (e.g. `https://smart-closet-backend-72xx.onrender.com`). When unset, the frontend calls `/api` and `/uploads` on its own origin, which the Vite dev proxy forwards to `:3000`.
  - `FRONTEND_URL` — set on the backend host (Render) to the frontend origin (e.g. `https://smartclosetmvp.netlify.app`) so CORS only allows that site. When unset, the backend allows any origin (`*`).

---

## 3. How to run it

> **Important:** Run **all** commands below from the **project root folder (`smart_closet_mvp/`)**. Do **not** `cd` into `backend/` or `frontend/`.

1. Clone the repository and enter the project root folder:

   ```bash
   git clone https://github.com/Saschha/smart_closet_mvp.git
   cd smart_closet_mvp
   ```

2. Install root test dependencies (`vitest`) so `npm test` works:

   ```bash
   npm install
   ```

3. Create the backend environment file and add your Gemini API key:

   ```bash
   cat << 'EOF' > backend/.env
   PORT=3000
   GEMINI_API_KEY=your_gemini_api_key_here
   EOF
   ```

4. Make the start script executable and start both the frontend (Vite) and backend (Express) servers (this automatically runs `npm install` inside `frontend/` and `backend/`):

   ```bash
   chmod +x run.sh
   ./run.sh
   ```

   _(Windows without Bash: run `npm install --prefix backend && npm install --prefix frontend`, then start both servers in two separate terminals using `npm --prefix backend run dev` and `npm --prefix frontend run dev`.)_

5. _(Optional)_ Run the automated backend test suite and coverage check from the root folder:
   ```bash
   npm test
   npm run coverage
   ```

---

## 4. How to know it worked

- In your terminal, you will see `Backend listening on http://localhost:3000` and Vite ready at `http://localhost:5173/`.
- Open `http://localhost:5173` in your browser. You will see two main sections:
  1. **Check an Item Before Buying** at the top (an image upload field and a **"Compare with my closet"** button).
  2. **Add to Wardrobe** below it (a form for photo, title, note, and tags) followed by a 2-column gallery of your saved clothes.
- When you upload a shopping photo and click compare, you either see matching wardrobe items with reasons for **Cut, Material, and Color**, or the message: _"No similar items found in your closet! Safe to buy."_

---

## 5. What it does not do yet (v2 Backlog)

- **Wardrobe deletion:** Users cannot delete or archive clothes they gave away yet (Task 7).
- **Large closet pagination / image resizing:** All valid closet photos are sent at full size in one comparison request, which can hit API request size limits if the wardrobe grows very large. Planned: pagination and downscaling with `sharp`.
- **User accounts & cloud storage:** Everything is stored on the server's disk (`backend/uploads/` and `backend/data/wardrobe.json`) for a single user without login.
- **Frontend component tests:** Automated Vitest tests cover the backend API and logic, while React UI behavior is currently verified manually.
- **Deduplicating repeated match IDs:** If Gemini returns the same wardrobe item ID more than once, it is currently listed more than once in the results (with a duplicate React key).
- **Orphan upload cleanup:** If writing `wardrobe.json` fails after the image file was saved, the image stays in `uploads/` without a wardrobe record.

---

## 6. Where the decisions live

- **Product & Feature Specs:** [`spec.md`](spec.md) and [`docs/spec-task2-ai-tagging.md`](docs/spec-task2-ai-tagging.md)
- **Architecture Decision Records (ADRs):** [`docs/adr-001-ai-tagging.md`](docs/adr-001-ai-tagging.md)
- **API & Seam Contract:** [`docs/boundary-upload.md`](docs/boundary-upload.md)
- **Project & AI Collaboration Rules:** [`CLAUDE.md`](CLAUDE.md)

---

## AI Usage & Verification

- **Where AI was used:** Claude Code was used to scaffold the React + Express monorepo, extract validation/storage modules, and generate unit/API tests (`Vitest`) and initial drafts for `spec.md` and `docs/`.
- **Debugging & architectural decisions:**
  - **One AI provider:** Both AI features (auto-tagging and visual comparison) were consolidated onto Google Gemini (`gemini-3.5-flash`), so a single `GEMINI_API_KEY` configures everything.
  - **Gemini timeouts:** Gemini rejected requests whose deadline was below its 10s minimum, so the tagging timeout was raised to 15s (comparison: 45s). Multi-step thinking was then disabled (`thinkingBudget: 0`) for both tagging and comparison, because it pushed multi-image comparisons past the 45s timeout and caused `DEADLINE_EXCEEDED` errors on Render.
  - **BUG-001 (concurrent saves):** Fixed by serializing writes to `wardrobe.json` through a queue and writing atomically (temp file + rename), so parallel uploads no longer lose records.
  - **Code-review fixes:** (1) "Safe to buy" is no longer shown when the backend reports `comparedCount: 0` (no wardrobe items were compared) or returns a malformed response, so an empty or unreadable closet can no longer look like a clean result. (2) Wardrobe load errors (`loadError`) are kept separate from save errors, and a stale initial load is cancelled after a save. (3) Uploads have a 10 MB Multer limit (413) and filenames are trimmed, so extension-only names like `.jpg` are rejected.
- **What was personally verified:** Every architecture decision (such as synchronous vs. background tagging in `ADR-001`) was chosen manually; all generated routes, boundary checks (0-byte, oversized, and invalid MIME uploads), atomic file writes, and Gemini API comparisons were personally tested via `npm test` (**55/55 passing**), `npm run coverage` (**98.3% line coverage**, ≥ 80% threshold), manual browser runs via `./run.sh`, and the live Netlify + Render deployment.
