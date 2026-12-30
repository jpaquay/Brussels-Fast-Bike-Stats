# 🚴 Brussels Fast Bike Stats (`fb.netdev.be`)

[![Live Portal](https://img.shields.io/badge/Live_Portal-fb.netdev.be-10b981?style=for-the-badge&logo=googlechrome&logoColor=white)](https://fb.netdev.be)
[![OpenAPI Docs](https://img.shields.io/badge/Swagger_OpenAPI_3.0-%2Fdocs-0284c7?style=for-the-badge&logo=swagger&logoColor=white)](https://fb.netdev.be/docs)
[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/License-CC_BY--NC--SA_4.0-ef9421?style=for-the-badge&logo=creativecommons&logoColor=white)](./LICENSE.md)
[![Powered by Gemini](https://img.shields.io/badge/AI_Engine-Gemini_Flash_%2B_Live_API-8b5cf6?style=for-the-badge&logo=google&logoColor=white)](https://ai.google.dev/)
[![Cloud Infrastructure](https://img.shields.io/badge/Infra-Firebase_Hosting_%2B_Cloud_Run-f59e0b?style=for-the-badge&logo=googlecloud&logoColor=white)](https://cloud.google.com/run)

**Brussels Fast Bike Stats** (also known as **Brussels Big Bike Counter**, hosted at **[https://fb.netdev.be](https://fb.netdev.be)**) is a real-time and multi-year bicycle mobility telemetry, weather correlation, and AI analytics platform for the **18 official Brussels Mobility counting stations** across the Brussels-Capital Region.

---

## ✨ Core Capabilities

1. **Trilingual Brussels Pulse Dashboard, Smart Rideability Weather & Ecological Impact (`/dashboard`)**
   - Full **100% EN / FR / NL** trilingual interface (`?lang=en|fr|nl`, persisted in `localStorage` and synced to `<html lang>`) covering all 5 tabs, drawers, modals, weather conditions/gear tips, corridor/commune names, and the consent banner, with keyboard-accessible WCAG navigation, skip-to-content landmark, `motion/react` reduced-motion-aware transitions (`<MotionConfig reducedMotion="user">`), and offline/stale-data resilience banners.
   - Real-time cumulative bicycle counts across all **18 canonical Brussels Mobility totems** (`src/data/stations.ts`) with optional 10-second live streaming toggle (defaults to FinOps-friendly on-demand mode) and a **Shareable Brussels Bike Pulse Card** (`ShareSnapshotModal`).
   - **Smart Rideability Weather Engine (`/api/weather`)**: Live + 24-hour hourly **Open-Meteo** forecast (`50.8503°N, 4.3517°E`) with a 10-minute SWR cache computing a `0–100` **Rideability Score** (`Optimal` / `Good` / `Breezy/Damp` / `Challenging`), **Best 2-Hour Ride Window Today**, and localized cyclist gear tips.
   - **Corridor Intelligence & Ecological Impact Ticker**: Live 6-corridor rollups, localized surge anomaly detection (`surge` / `elevated` / `normal` / `quiet`), km cycled (`4.2 km/trip`), and displaced car CO₂ avoided (`171 g/km`).
2. **Corridor Map 2.0, Flow Intensity Heatmap & Head-to-Head Station Duel (`/map`, `/hotspots`)**
   - Interactive Leaflet visualization with localized **Google Maps** (`&hl=en|fr|nl`), **Google Satellite**, and **OpenStreetMap** (`tile.openstreetmap.org`) tile layers, CSS dark-mode tile filtering, automatic `tileerror` failover between Google Maps and OpenStreetMap, XSS-safe escaped SVG markers, corridor/commune filter chips, Flow Intensity Heatmap overlay, live counts, average speed metrics, peak records, and lazy-loaded WebP street-level photography.
   - **Head-to-Head Station Duel** (`StationDuelModal`) with deep-linkable `?compare=A,B` URLs, 30-day comparative sparklines, and RFC-4180 formula-safe CSV downloads.
3. **Interactive Multi-Year Season Analytics (2019–2026) & Heatwave Simulator (`/analytics`, `/stats`)**
   - Lazy-loaded multi-year monthly and annual volume curves from **2019 (3.13M)** through **2025 (13.45M)** and the **2026 season trajectory (13.51M full-year run-rate)**.
   - Station Isolator, Corridor Share Breakdown, Daily/Hourly commuter signature toggle, one-click open-data CSV exports (`/api/export.csv`), and an interactive **Heatwave Sensitivity Simulator** modeling commuter elasticity between `27°C` and `37°C+`.
4. **Interactive OpenAPI 3.0 Swagger Explorer & Operational Health (`/docs`, `/api-docs/openapi.json`, `/api/healthz`)**
   - Self-hosted, CSP-compliant **Swagger UI 5.36** (`public/vendor/swagger-ui/`, `validatorUrl: null`) with full **OpenAPI 3.0 parity** across all 16 `server.ts` API routes (verified by `tests/openapiParity.test.ts`), allowing developers and researchers to inspect `/api/healthz` cache warmth & FinOps quota status and download the complete OpenAPI 3.0 specification.
5. **Gracq AI Cycling Assistant & Voice 2.0 (`/live`)**
   - Live-grounded conversational cycling expert powered by **Gemini Flash** (`ThinkingLevel.LOW`, grounded with live Brussels counter totals, top 3 stations, live weather, and active `EN`/`FR`/`NL` language), `AbortController` timeout/cancellation & `isError` retry hygiene (`src/components/GracqChatDrawer.tsx`), hardened `ReactMarkdown` links/images (`http:`/`https:`/`mailto:` only with `rel="noopener noreferrer"`), Google Maps grounding (`/api/maps-chat`), and cycling image generation (`/api/image`).
   - **Gracq Voice 2.0**: Bidirectional 16kHz/24kHz PCM voice streaming over WebSockets (`/live?lang=...`, discovered via `/api/voice-config`, default model `gemini-live-1`) using off-main-thread **`AudioWorkletNode`** capture (`public/pcm-capture-worklet.js`), a gapless 24kHz PCM playback queue with barge-in interruption, and automatic `goAway` session rotation.
6. **PWA Offline Support, Privacy-First GA4 Consent Telemetry & `$0`-API-Cost Verification Flywheel**
   - Installable Progressive Web App (`public/manifest.webmanifest` + `public/sw.js` `v4` with bounded API cache and `/nd-analytics.js` + `/sw.js` bypass), **Basic Consent Mode v2** default-deny analytics with LCP-safe deferred boot (`public/nd-analytics.js` v4.3 + typed zero-PII `src/services/analytics.ts`), `React.lazy` route/modal code-splitting, and **624 offline tests across 155 suites (50 test files)** covering security/CSP/PWA/ARIA, WCAG 2.2 AA & focus-trap navigation, OpenAPI 3.0 parity, BFF/storage/weather/corridor/fetch/voice/SW resilience & edge-case hardening, live-audit CLI (`scripts/audit_live_site.ts`), E2E integration, i18n/GA4, and the eval flywheel (`tests/evalFlywheel.test.ts`, 8/8 checks).

---

## 🏗️ System Architecture & FinOps Surge Protection

```mermaid
flowchart LR
    Browser["Cyclist / Researcher Browser"] -->|"HTTPS"| Hosting["Firebase Hosting CDN (fb.netdev.be / bigbbc.web.app)"]
    Hosting -->|"Static Assets (/dist)"| SPA["React 19 + Tailwind v4 + Leaflet + Recharts"]
    Hosting -->|"API Rewrites (/api/**, /docs, /live)"| CloudRun["Cloud Run: bbbc-backend (europe-west1, Node 22)"]

    subgraph "Multi-Layer Security & FinOps Shield (server.ts)"
        CloudRun --> OriginCheck["Origin & Host Guard"]
        OriginCheck --> RateLimit["Sliding-Window Rate Limiter (120/min API, 6/min LLM)"]
        RateLimit --> EcoShield["Gracq Eco-Shield (30 req/day/IP, 350 req/day Global Cap)"]
        EcoShield --> DedupCache["30-Min Prompt Deduplication Cache"]
    end

    subgraph "4-Tier Resilient Storage Engine (historyStorage.ts)"
        CloudRun --> MemCache["Tier 1: In-Memory SWR Cache (10s Live / 6h Aggregated)"]
        MemCache --> DiskCache["Tier 2: Local Container Disk (/data/history/*.json)"]
        DiskCache --> GCS["Tier 3: Cloud Storage (gs://${GCS_HISTORY_BUCKET})"]
        GCS --> Upstream["Tier 4: Brussels Mobility API (3s Timeout) + Synthetic Fallback"]
    end

    DedupCache --> Gemini["Gemini Flash + Multimodal Live API"]
    CloudRun --> Weather["Open-Meteo Brussels Weather API"]
```

> 📖 **Deep-Dive Engineering & Security Review**: See **[docs/ARCHITECTURE_REVIEW.md](./docs/ARCHITECTURE_REVIEW.md)** for the full architecture audit, security findings matrix (`SEC-01` through `SEC-04`), and FinOps cost model.

---

## 📍 Directory of the 18 Brussels Mobility Bike Counter Stations

| Station ID | Street Location | District / Municipality | Coordinates | Avg Speed | Peak Hour Record | Peak Day Record |
| :--- | :--- | :--- | :--- | :---: | :--- | :--- |
| **`CB1101`** | Avenue des Arts 26 (Inner Ring Cycle Highway) | Brussels-City (1000) | `50.8467, 4.3685` | 18.4 km/h | 540 bikes/h (08:30) | 4,890 bikes |
| **`CB1142`** | Rue de la Loi 130 (European Quarter Track) | European Quarter (1000) | `50.8436, 4.3792` | 19.2 km/h | 610 bikes/h (08:45) | 5,210 bikes |
| **`CB1143`** | Rue de la Loi 145 (Schuman Direction) | Schuman (1000) | `50.8430, 4.3820` | 17.8 km/h | 490 bikes/h (17:30) | 4,450 bikes |
| **`CB2105`** | Boulevard Poincaré 75 (Gare du Midi Link) | Anderlecht / Midi (1070) | `50.8402, 4.3361` | 16.5 km/h | 430 bikes/h (17:15) | 3,920 bikes |
| **`CAT17`** | Quai de Veeweyde 11 (Canal Cycle Express) | Anderlecht Canal (1070) | `50.8320, 4.3050` | 21.3 km/h | 380 bikes/h (18:00) | 3,150 bikes |
| **`CB02411`** | Chaussée de Vilvorde (North Industrial Track) | Laeken / North (1020) | `50.8870, 4.3710` | 22.1 km/h | 310 bikes/h (07:45) | 2,680 bikes |
| **`CB1599`** | Avenue Franklin Roosevelt 48 (ULB Campus) | Ixelles Campus (1050) | `50.8120, 4.3810` | 18.9 km/h | 410 bikes/h (09:00) | 3,450 bikes |
| **`CB1699`** | Avenue Franklin Roosevelt 19 (Bois de la Cambre) | Bois de la Cambre (1050) | `50.8160, 4.3750` | 19.7 km/h | 460 bikes/h (17:45) | 3,890 bikes |
| **`CEE016`** | Avenue Général Jacques 210 (Ixelles Ring) | Ixelles Ring (1050) | `50.8240, 4.3850` | 17.4 km/h | 520 bikes/h (08:30) | 4,100 bikes |
| **`CEK049`** | Boulevard Général Jacques VUB (Etterbeek Hub) | VUB / Etterbeek (1050) | `50.8210, 4.3910` | 18.1 km/h | 580 bikes/h (08:50) | 4,620 bikes |
| **`CEK18`** | Avenue de Tervueren 28 (Cinquantenaire) | Etterbeek (1040) | `50.8400, 4.3980` | 20.4 km/h | 490 bikes/h (18:10) | 4,050 bikes |
| **`CEK31`** | Avenue des Nerviens 135 (Jourdan Link) | Etterbeek / EU (1040) | `50.8380, 4.3880` | 17.9 km/h | 390 bikes/h (08:40) | 3,320 bikes |
| **`CEV011`** | Avenue Léopold III (NATO Highway) | Evere / NATO (1140) | `50.8710, 4.4090` | 21.8 km/h | 330 bikes/h (08:15) | 2,890 bikes |
| **`CJE181`** | Avenue de l'Exposition (Jette Highway) | Jette (1090) | `50.8860, 4.3290` | 19.1 km/h | 290 bikes/h (17:30) | 2,510 bikes |
| **`CJM90`** | Quai des Charbonnages 8 (Molenbeek Canal) | Molenbeek (1080) | `50.8520, 4.3410` | 18.6 km/h | 570 bikes/h (08:35) | 4,780 bikes |
| **`CLW239`** | Boulevard de la Woluwe 34 (Woluwe Shopping) | Woluwe-St-Lambert (1200) | `50.8490, 4.4390` | 20.8 km/h | 270 bikes/h (18:00) | 2,240 bikes |
| **`COM205`** | Boulevard du Souverain 213 (Sonian Forest) | Auderghem (1160) | `50.8140, 4.4280` | 21.5 km/h | 340 bikes/h (17:45) | 2,950 bikes |
| **`CVT387`** | Rue de Hal 164 (Forest Connector) | Forest (1190) | `50.8010, 4.3180` | 17.2 km/h | 260 bikes/h (08:20) | 2,180 bikes |

---

## 🔌 REST & WebSocket API Reference

| Method | Endpoint | Caching / Rate Limit | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/bike-data` | 10s SWR cache (`stale-cache` fallback) + 1 daily GCS snapshot | Live counter telemetry (`hour_cnt`, `day_cnt`, `year_cnt`) across all active stations. |
| `GET` | `/api/bike-devices` | 1-hour SWR cache (`stale-cache` fallback) | GeoJSON FeatureCollection of all Brussels Mobility bicycle counting devices. |
| `GET` | `/api/bike-history` | 1-hour in-memory cache + stale-cache `200` fallback (`504` on cold timeout) | Raw historical summary proxy from `data.mobility.brussels`. |
| `GET` | `/api/aggregated-stats` | 6-hour SWR + CDN `s-maxage=3600` | Reconciled multi-year (2019–2026) monthly & annual series + live YTD totals. |
| `GET` | `/api/bike-history-query` | Disk + GCS + CDN `s-maxage=1800` | Station-specific daily history (`?featureID=CB1101&startDate=YYYYMMDD&endDate=YYYYMMDD`). |
| `GET` | `/api/weather` | 10-min SWR cache + deterministic fallback | Real-time + 24h Brussels weather (Open-Meteo), `0–100` Rideability Score, Best 2-Hour Ride Window & gear tips. |
| `GET` | `/api/corridors` | 30s cache + baseline fallback | Live 6-corridor Brussels cycling rollups, regional share `%`, and station telemetry. |
| `GET` | `/api/export.csv` | 20 req/min + 30s cache | RFC-4180 formula-injection-safe live counter telemetry CSV download (`brussels-bike-counters-live.csv`). |
| `GET` | `/api/healthz` | `Cache-Control: no-store` | Service liveness, uptime, cache warmth, and FinOps daily LLM quota status (zero secrets). |
| `POST` | `/api/chat` | 6 req/min + 30/day/IP + 30m dedup cache | Live-grounded Gracq AI cycling assistant (Gemini Flash, `ThinkingLevel.LOW`, `en`/`fr`/`nl`). |
| `POST` | `/api/maps-chat` | 6 req/min + 30/day/IP + 30m dedup cache | Gemini Flash grounded with Google Maps tools. |
| `POST` | `/api/stats-analysis` | 6 req/min + 30/day/IP + 30m dedup cache | Automated live-grounded AI commentary on station or seasonal counter datasets. |
| `POST` | `/api/image` | 6 req/min + 5/day/IP + 30m cache | Cycling visual synthesis via Gemini image generation (MIME allow-list: PNG/JPEG/WebP). |
| `GET` | `/api/voice-config` | Public | Returns configured WebSocket URL (`wsUrl`) for Live Voice 2.0 sessions. |
| `GET` / `POST` | `/api/admin/backfill` | `GET` → `405` (`Allow: POST`); `POST` brute-force limited + timing-safe `X-Admin-Token` | Triggers background historical GCS backfill across all 18 counters (2018–2026) with concurrency mutex. |
| `GET` | `/docs` & `/api-docs/openapi.json` | Public (self-hosted Swagger UI, `validatorUrl: null`) | Interactive Swagger UI & raw OpenAPI 3.0 JSON specification (16 documented API paths). |
| `WS` | `wss://fb.netdev.be/live` | WebSocket (`?lang=en\|fr\|nl`, 180s max session) | Bidirectional Voice 2.0 streaming via Gemini Multimodal Live API (`Zephyr` voice, `AudioWorkletNode` capture). |

---

## 🚀 Local Development & Cloud Deployment

### 1. Local Development
```bash
# Install dependencies (Node.js 22+)
npm install

# Configure environment variables (see .env.example)
cp .env.example .env.local

# Run TypeScript type check
npm run lint

# Run all offline ($0 API cost) unit, BFF, CSP/PWA/a11y, WCAG 2.2 AA, OpenAPI parity, E2E & eval tests (624 tests / 155 suites)
npm test
npm run test:eval

# Build production SPA (dist/) + Node 22 CJS server bundle (dist-server/server.cjs)
npm run build

# Launch Express API + Vite HMR + WebSocket server on http://127.0.0.1:3000
npm run dev
```

### 2. Production Deployment (`${FIREBASE_PROJECT_ID}` / `europe-west1`)
Production deployments are automated via [`deploy.sh`](./deploy.sh), which:
1. Runs `npm run lint` and builds both the Vite SPA bundle (`dist/`) and the esbuild Node 22 CJS server bundle (`dist-server/server.cjs`, isolated from Firebase Hosting).
2. Snapshots and automatically restores the sanitized `.firebaserc` template via an `EXIT` trap so deployments never leave project IDs in the working tree.
3. Builds and deploys the container image to **Google Cloud Run** (`bbbc-backend` in `europe-west1`) with secrets mounted from **Google Cloud Secret Manager** (`--set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest,...`).
4. Deploys static assets and CDN rewrites to **Firebase Hosting** multisite target `hosting:bbbc` (`https://bigbbc.web.app` / custom domain **`https://fb.netdev.be`**).

```bash
# Preview deployment commands without making changes
FIREBASE_PROJECT_ID="your-firebase-project-id" ./deploy.sh --dry-run

# Execute full production deployment
FIREBASE_PROJECT_ID="your-firebase-project-id" ./deploy.sh

# Verify live security headers, API health, SW/analytics caching, and exposure checks
npx tsx scripts/audit_live_site.ts --base-url https://fb.netdev.be --markdown
```

---

## 📚 Documentation Index

| Document | Purpose |
| :--- | :--- |
| [`docs/ARCHITECTURE_REVIEW.md`](./docs/ARCHITECTURE_REVIEW.md) | System topology, security matrix (`SEC-01`–`SEC-04`), FinOps model, and Wave 1–6 hardening history. |
| [`docs/RELEASE_CHECKLIST.md`](./docs/RELEASE_CHECKLIST.md) | Pre-deploy verification gate, manual/scripted deployment commands, live smoke checks, and rollback runbook. |
| [`docs/LEARNINGS.md`](./docs/LEARNINGS.md) | Engineering learnings, caching/security invariants, and release hygiene gotchas. |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md) | Local dev setup, how to add a Brussels Mobility station, security/FinOps rules, and PR checklist. |
| [`SECURITY.md`](./SECURITY.md) | Supported versions, security baseline, and private vulnerability reporting process. |

---

## 🙏 Credits & Open Data Attributions

**Brussels Fast Bike Stats (`fb.netdev.be`)** is authored and maintained by **Jerome CG Paquay ([@jpaquay](https://github.com/jpaquay))** and stands on the shoulders of Brussels' open mobility ecosystem:

- **[Brussels Mobility / Bruxelles Mobilité Open Data](https://data.mobility.brussels/en/info/rt_counting/)** — Real-time and historical bicycle counter API streams (`https://data.mobility.brussels/bike/api/counts/`) published under the Brussels Regional Open Data Licence.
- **[Bike.brussels](https://bike.brussels/)** — Regional cycling infrastructure portal and mobility initiatives across the Brussels-Capital Region.
- **[Ben Baudart — Brussels Bike Counters (`johndoe.be/lab/bbc/`)](https://johndoe.be/lab/bbc/)** — Field documentation, station reference mapping, and original counter photography inspiration.
- **[GRACQ — Les Cyclistes Quotidiens](https://www.gracq.org/)** — Inspiration for the **Gracq AI** everyday cyclist persona advocating for safe, joyful cycling in Brussels and Wallonia.
- **[Open-Meteo Weather API](https://open-meteo.com/)** — Free, open-source high-resolution meteorological forecasts for Brussels (`50.8503°N, 4.3517°E`).
- **Google Cloud & Google Gemini** — Powered by **Gemini Flash**, **Gemini Multimodal Live API**, **Google Maps Platform**, **Firebase Hosting**, **Cloud Run**, and **Google Cloud Storage**.

---

## 📜 License (`CC BY-NC-SA 4.0`)

This project, its documentation, curated station metadata, and visual assets are licensed under the **[Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License (`CC BY-NC-SA 4.0`)](./LICENSE.md)**.

You are free to **Share** (copy and redistribute) and **Adapt** (remix, transform, and build upon) this work for **non-commercial purposes**, provided you give appropriate credit (**Attribution**) and distribute your contributions under the same license (**ShareAlike**). See [`LICENSE.md`](./LICENSE.md) for the full terms.

---

## 🤝 Contributing

Contributions are welcome! Please read **[CONTRIBUTING.md](./CONTRIBUTING.md)** for instructions on setting up your local environment, adding new Brussels Mobility counting stations, respecting our FinOps and Zero-Hardcoded-Secrets guardrails, and submitting pull requests under `CC BY-NC-SA 4.0`.

<!-- BEGIN_FOOTER -->
---
*Built with ❤️ by the Agentic Platform Team at ⚡[web3.netdev.be](https://web3.netdev.be/)⚡*
<!-- END_FOOTER -->
