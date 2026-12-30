# Contributing to Brussels Fast Bike Stats (`fb.netdev.be`)

Thank you for your interest in contributing to **Brussels Fast Bike Stats** (`https://fb.netdev.be`) — an open, community-driven real-time and multi-year analytics platform for the Brussels Mobility bicycle counting network!

All contributions — from adding newly deployed Brussels Mobility counter totems, improving data visualizations, refining FinOps caching and rate-limiting layers, translating UI copy (EN/FR/NL), or contributing street-level station photography — are warmly welcomed.

---

## 📜 Licensing & ShareAlike Agreement (`CC BY-NC-SA 4.0`)

By submitting a pull request, issue, dataset, photograph, or documentation improvement to this repository, you agree that your contribution is licensed under the **[Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International (`CC BY-NC-SA 4.0`)](./LICENSE.md)** license.

Please ensure that any third-party datasets, photographs, or map assets you include are compatible with `CC BY-NC-SA 4.0` or the **Brussels Mobility Open Licence** and include proper attribution in both code comments and the `README.md` / `HelpTab.tsx` credits section.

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

1. **Canonical Station Registry ([`src/data/stations.ts`](./src/data/stations.ts))**
   - Add the new station entry (e.g., `CBxxxx`) to `STATIONS` with its GPS coordinates, corridor ID, commune/district, street label, and daily baseline.
   - `STATION_MAP`, `VALID_COUNTERS`, `SHORT_STATION_LABELS`, and `STATION_DAILY_BASELINES` are all derived automatically from `STATIONS` and consumed by both `src/services/historyStorage.ts` and `src/App.tsx`.
2. **Street-Level Photography & Card Metadata ([`src/data/counterPhotos.ts`](./src/data/counterPhotos.ts))**
   - Add the matching station key with its `photo` path, street `caption`, `district`, `speedAvg`, `peakHour`, `peakDay`, `lat`, and `lng`.
   - Add an optimized `.webp` asset under `public/images/counters/<STATION_ID>.webp`.
3. **Verification Fixtures ([`tests/evalFlywheel.test.ts`](./tests/evalFlywheel.test.ts))**
   - Add the new station ID to `EXPECTED_COUNTER_IDS` and update the expected WebP count so `npm test` and `npm run test:eval` validate asset integrity and registry parity.

---

## 🛡️ Security & FinOps Guardrails (Mandatory Rules)

To keep **Brussels Fast Bike Stats (`fb.netdev.be`)** 100% free, fast, and resilient against public abuse or runaway cloud bills, all pull requests must respect these engineering invariants:

1. **Zero Hardcoded Secrets**:
   - **Never** commit real API keys (Google API keys, service account JSON files, or admin tokens) to Git (including inside `.env.example`, test fixtures, or scripts).
   - Always run a secret scan (`git diff --cached` / `scan-secrets`) before committing.
   - In production on Cloud Run, secrets must be mounted exclusively from **Google Cloud Secret Manager** (`--set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest`).
2. **Preserve Multi-Layer FinOps Rate Limiting ([`server.ts`](./server.ts))**:
   - Any new LLM or compute-intensive API route **must** be protected by `createRateLimiter(...)` and `publicAgentGuard`.
   - Maintain strict prompt clamping (`MAX_PROMPT_CHARS = 800`), history truncation (`MAX_HISTORY_TURNS = 6`), low-thinking configuration (`ThinkingLevel.LOW`), and 30-minute deduplication caching (`promptResponseCache`).
3. **Preserve Storage Write Caps ([`src/services/historyStorage.ts`](./src/services/historyStorage.ts))**:
   - All date-range query inputs must pass through `sanitizeDateRange()` to prevent GCS Class-A write-amplification attacks.
   - Daily snapshot writes to `gs://${GCS_HISTORY_BUCKET}` are capped at **1 write per calendar day** (`persistDailySnapshotIfNeeded`).

---

## 🧪 Pre-Commit Checklist

Before opening a Pull Request, please verify:
- [ ] `npm run lint` (`tsc --noEmit`) completes with **zero errors**
- [ ] `npm test` and `npm run test:eval` pass cleanly (`$0` API cost)
- [ ] `npm run build` cleanly compiles both the Vite frontend bundle (`dist/`) and the Node 22 CJS server bundle (`dist-server/server.cjs`)
- [ ] If modifying deployment config, `FIREBASE_PROJECT_ID="your-firebase-project-id" ./deploy.sh --dry-run` succeeds cleanly
- [ ] No API keys, `.env.local` values, or runtime cache files appear in `git status` or `git diff`
- [ ] Any new data sources or photography include proper attribution in `README.md` and remain compatible with `CC BY-NC-SA 4.0` (`LICENSE.md`)
