# Contributing to Brussels Fast Bike Stats (`fb.netdev.be`)

Thank you for your interest in contributing to **Brussels Fast Bike Stats** (`https://fb.netdev.be`) — an open, community-driven real-time and multi-year analytics platform for the Brussels Mobility bicycle counting network!

All contributions — from adding newly deployed Brussels Mobility counter totems, improving data visualizations, refining FinOps caching and rate-limiting layers, translating UI copy (EN/FR/NL), or contributing street-level station photography — are warmly welcomed.

---

## 📜 Licensing & ShareAlike Agreement (`CC BY-SA 4.0`)

By submitting a pull request, issue, dataset, photograph, or documentation improvement to this repository, you agree that your contribution is licensed under the **[Creative Commons Attribution-ShareAlike 4.0 International (`CC BY-SA 4.0`)](./LICENSE)** license.

Please ensure that any third-party datasets, photographs, or map assets you include are compatible with `CC BY-SA 4.0` or the **Brussels Mobility Open Licence** and include proper attribution in both code comments and the `README.md` / `HelpTab.tsx` credits section.

---

## 🛠️ Local Development Environment Setup

### Prerequisites
- **Node.js 22+** (`nvm use 22`)
- **npm** or **bun**
- A **Google Gemini API Key** (only required if testing the Gracq AI chat, Maps grounding, or Multimodal Live WebSocket voice endpoints locally)

### Quickstart
```bash
# 1. Clone the repository
git clone https://github.com/jpaquay/Brussels-Fast-Bike-Stats.git
cd Brussels-Fast-Bike-Stats

# 2. Install dependencies
npm install

# 3. Copy the environment template and set your local keys
cp .env.example .env.local

# 4. Run type-checking & linter
npm run lint

# 5. Start the full-stack Express + Vite + WebSocket development server on port 3000
npm run dev
```

Open **`http://localhost:3000`** in your browser. Direct SPA routes (`/dashboard`, `/map`, `/analytics`, `/help`, `/docs`) and OpenAPI JSON (`/api-docs/openapi.json`) are served automatically.

---

## 🚲 How to Add or Update a Brussels Mobility Bike Counter Station

When Brussels Mobility installs a new counting totem or relocates an existing station, update the following 3 files:

1. **Station Metadata & Street-Level Photo ([src/data/counterPhotos.ts](file:///usr/local/google/home/jpaquay/dev/Apps/fb.netdev.be/src/data/counterPhotos.ts))**
   - Add the new station code (e.g., `CBxxxx`) with its GPS coordinates (`lat`, `lng`), street caption, district, typical speed average (`speedAvg`), peak hour (`peakHour`), and peak daily flow (`peakDay`).
   - Add optimized `.webp` (and fallback `.jpg`) photography under `public/images/counters/<STATION_ID>.webp`.
2. **Allowlist & Baseline Synthesis ([src/services/historyStorage.ts](file:///usr/local/google/home/jpaquay/dev/Apps/fb.netdev.be/src/services/historyStorage.ts))**
   - Add the station ID to the `VALID_COUNTERS` set so `/api/bike-history-query` accepts and caches historical queries for that sensor.
   - Add a realistic daily baseline in `generateSyntheticHistory()` so offline/fallback rendering remains accurate if the upstream Brussels Mobility API times out.
3. **Short Labels in Dashboard Dropdown ([src/App.tsx](file:///usr/local/google/home/jpaquay/dev/Apps/fb.netdev.be/src/App.tsx))**
   - Add `<STATION_ID>: '<STATION_ID> — Street Name, Postal Code'` to `SHORT_STATION_LABELS`.

---

## 🛡️ Security & FinOps Guardrails (Mandatory Rules)

To keep **Brussels Fast Bike Stats (`fb.netdev.be`)** 100% free, fast, and resilient against public abuse or runaway cloud bills, all pull requests must respect these engineering invariants:

1. **Zero Hardcoded Secrets**:
   - **Never** commit real API keys (`AIzaSy...`), service account JSON files, or admin tokens to Git (including inside `.env.example`, test fixtures, or scripts).
   - Always run a secret scan (`git diff --cached` / `scan-secrets`) before committing.
   - In production on Cloud Run, secrets must be mounted exclusively from **Google Cloud Secret Manager** (`--set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest`).
2. **Preserve Multi-Layer FinOps Rate Limiting ([server.ts](file:///usr/local/google/home/jpaquay/dev/Apps/fb.netdev.be/server.ts))**:
   - Any new LLM or compute-intensive API route **must** be protected by `createRateLimiter(...)` and `publicAgentGuard`.
   - Maintain strict prompt clamping (`MAX_PROMPT_CHARS = 800`), history truncation (`MAX_HISTORY_TURNS = 6`), low-thinking configuration (`ThinkingLevel.LOW`), and 30-minute deduplication caching (`promptResponseCache`).
3. **Preserve Storage Write Caps ([src/services/historyStorage.ts](file:///usr/local/google/home/jpaquay/dev/Apps/fb.netdev.be/src/services/historyStorage.ts))**:
   - All date-range query inputs must pass through `sanitizeDateRange()` to prevent GCS Class-A write-amplification attacks.
   - Daily snapshot writes to `gs://netdev-firebase-bike-history` are capped at **1 write per calendar day** (`persistDailySnapshotIfNeeded`).

---

## 🧪 Pre-Commit Checklist

Before opening a Pull Request, please verify:
- [ ] `npm run lint` (`tsc --noEmit`) completes with **zero errors**
- [ ] `npm run build` cleanly compiles both the Vite frontend bundle (`dist/`) and the Node 22 CJS server bundle (`dist/server.cjs`)
- [ ] No API keys or `.env.local` values appear in `git status` or `git diff`
- [ ] Any new data sources or photography include proper attribution in `README.md` and `LICENSE`
