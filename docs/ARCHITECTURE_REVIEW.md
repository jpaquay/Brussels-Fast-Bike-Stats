# Architecture, Security, FinOps & Reliability Review — Brussels Fast Bike Stats (`fb.netdev.be`)

> **Review Date:** December 21, 2026 (Updated post Wave 1–3 Enhancement Flywheel; initial audit September 19, 2026)
> **Target Portal:** `https://fb.netdev.be` (Firebase Hosting site `bbbc` / `bigbbc` → Cloud Run service `bbbc-backend` in `europe-west1`)
> **Repository:** `https://github.com/jpaquay/Brussels-Fast-Bike-Stats` (formerly `jpaquay/fb.netdev.be`)
> **License:** Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International (`CC BY-NC-SA 4.0`)

---

## 1. Executive Summary & Repository Alignment Audit

During the comprehensive engineering review of `fb.netdev.be`, we identified and resolved a critical repository divergence:

1. **Repository vs. Production Drift Resolved**:
   - Live production traffic on **`https://fb.netdev.be`** serves the **Brussels Fast Bike Stats / Brussels Big Bike Counter (`bbbc`)** application (React 19 + Leaflet + Recharts frontend backed by Express 4 + Gemini Flash + Google Cloud Storage on Cloud Run `europe-west1`).
   - Previously, the original Git repository contained an older, unrelated AI Studio graph visualization prototype (*Secure Software Delivery Shield*, commit `5d08daf`), while the true `fb.netdev.be` production codebase lived in a separate local workspace without Git version control.
   - **Action Taken**: Preserved commit `5d08daf` on branch `archive/sds-graph-demo` (pushed to origin so zero historical work was lost) and synchronized the complete production `fb.netdev.be` source tree, assets, OpenAPI 3.0 spec, and counter station photography into the Git repository.

---

## 2. System Architecture & Data Pipeline Review

### 2.1 High-Level Request & Caching Topology

```mermaid
flowchart TD
    User["Cyclist / Citizen / Researcher Browser"] -->|"HTTPS (fb.netdev.be)"| CDN["Firebase Hosting Global CDN (Site: bbbc / bigbbc)"]
    CDN -->|"Static SPA Bundle (/assets/*, /images/*)"| SPA["React 19 + Tailwind v4 + Leaflet + Recharts SPA"]
    CDN -->|"Dynamic Rewrites (/api/**, /docs, /live)"| CR["Cloud Run: bbbc-backend (europe-west1, Node 22)"]

    subgraph "Express Backend Guardrails (server.ts)"
        CR --> OriginGuard["10x Origin & Host-Header Guard (ALLOWED_FRONTEND_DOMAINS)"]
        OriginGuard --> RateLimit["Sliding-Window Rate Limiter (120 req/min API, 6 req/min LLM)"]
        RateLimit --> FinOpsGuard["Gracq Eco-Shield FinOps Guard (30 req/day/IP, 350 req/day Global Circuit Breaker)"]
        FinOpsGuard --> DedupCache["30-Minute Prompt Deduplication Cache"]
    end

    subgraph "4-Tier Historical Storage Engine (historyStorage.ts)"
        CR --> Tier1["Tier 1: In-Memory SWR Cache (10s Live / 6h Aggregated Stats)"]
        Tier1 -->|"Miss"| Tier2["Tier 2: Local Container Disk Cache (/data/history/*.json, <2ms)"]
        Tier2 -->|"Miss"| Tier3["Tier 3: Google Cloud Storage (gs://${GCS_HISTORY_BUCKET})"]
        Tier3 -->|"Miss"| Tier4["Tier 4: Brussels Mobility Live API (3s AbortController Timeout) + Deterministic Fallback"]
    end

    DedupCache --> Gemini["Google Gemini Flash + Multimodal Live WebSocket (/live)"]
    CR --> OpenMeteo["Open-Meteo Brussels Weather API (50.8503°N, 4.3517°E)"]
```

### 2.2 Architectural Strengths
- **4-Tier Resilient Storage Engine ([`src/services/historyStorage.ts`](../src/services/historyStorage.ts))**:
  - Gracefully degrades across Container Memory → Container Local Disk (`data/history/`) → Google Cloud Storage (`gs://${GCS_HISTORY_BUCKET}`) → Live Brussels Mobility API (`https://data.mobility.brussels/bike/api/counts/` with a strict 3-second `AbortController` timeout) → Deterministic sinusoidal weekday/weekend synthesis (`generateSyntheticHistory`).
  - Guarantees **100% uptime and zero blank charts** even when upstream municipal APIs experience outages.
- **Reconciled Multi-Year Accounting Invariant**:
  - Every annual series (2019–2025 actuals + 2026 actual/projected trajectory) maintains the strict mathematical invariant $\sum_{m=1}^{12} \text{MonthlyCount}_{y,m} \equiv \text{AnnualTotal}_y$ so monthly bar charts and annual totals never diverge.
- **Exemplary FinOps & Anti-Abuse Engineering ([`server.ts`](../server.ts))**:
  - **Layer 1**: Automated scraper User-Agent blocking (`curl`, `wget`, `python-requests`, `scrapy`, `go-http-client`).
  - **Layer 2**: Sliding-window burst rate limiting (`6 req/min` on LLM endpoints, `120 req/min` on general API routes).
  - **Layer 3**: Per-IP daily quota (`30 AI queries / 24h`) + Global daily circuit breaker (`350 AI queries / 24h` across all IPs, capping worst-case daily LLM spend to **< $0.10/day**).
  - **Layer 4**: 30-minute in-memory prompt deduplication cache (`promptResponseCache`) + strict input clamping (`MAX_PROMPT_CHARS = 800`, `MAX_HISTORY_TURNS = 6`, `ThinkingLevel.LOW`, `maxOutputTokens = 450`).
  - **Layer 5**: GCS write amplification protection via `sanitizeDateRange()` and a once-per-calendar-day snapshot write gate (`max 30 GCS Class-A writes/month`).

---

## 3. Security Audit & Findings Matrix

| ID | Severity | Location | Finding Description | Status / Remediation |
| :--- | :--- | :--- | :--- | :--- |
| **SEC-01** | **CRITICAL** | [`.env.example`](../.env.example#L4) | Hardcoded `GEMINI_API_KEY` (`<REDACTED>`) committed in template file. | **REMEDIATED**: Sanitized `.env.example` in both workspaces to use safe placeholders and documented Secret Manager injection (`--set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest`). Recommend rotating this key in Google Cloud Console if it was ever active. |
| **SEC-02** | **MEDIUM** | [`index.html`](../index.html#L20) | Client-side Google Maps JavaScript API key (`<REDACTED>`) embedded directly in `<script src="...">`. | **REMEDIATED**: Replaced hardcoded key in `index.html` with Vite environment substitution (`%VITE_GOOGLE_MAPS_API_KEY%`) and enforced HTTP Referrer restrictions (`https://fb.netdev.be/*`, `https://bigbbc.web.app/*`). |
| **SEC-03** | **LOW** | [`server.ts`](../server.ts#L134-L149) | Production origin enforcement relies on `X-Forwarded-Host`, `Host`, and `Via` headers. Behind Cloud Run + Firebase Hosting rewrites, `X-Forwarded-Host` is trustworthy, but direct Cloud Run URL invocation is set to `--allow-unauthenticated` in `deploy.sh`. | **RECOMMENDATION**: Keep the Express origin middleware active and consider Cloud Run `--ingress=internal-and-cloud-load-balancing` if migrating from Firebase Hosting rewrites to GCLB in the future. |
| **SEC-04** | **LOW** | [`server.ts`](../server.ts#L60-L140) | Rate limit maps (`hits`, `ipDailyQuota`, `promptResponseCache`) and `globalDailyLlmCount` are stored in process memory; unbounded Map keys could grow under spoofed `X-Forwarded-For` floods. | **RESOLVED**: Enforced strict bounded-map eviction via `setBoundedMap()` (`MAX_TRACKED_IPS = 2000`, `MAX_CACHE_ENTRIES = 256`), switched `getClientIp()` to trust the rightmost `X-Forwarded-For` edge hop appended by GFE/Cloud Run, added WebSocket concurrency caps (`MAX_CONCURRENT_WS = 20`, `MAX_IP_CONCURRENT_WS = 2`), and enforced BFF security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `x-powered-by` disabled) verified by `tests/e2eIntegration.test.ts`. |
| **ENG-01** | **INFO** | [`src/hooks/useLiveVoice.ts`](../src/hooks/useLiveVoice.ts#L348-L391) | Previously relied exclusively on deprecated Web Audio API `AudioContext.createScriptProcessor(4096, 1, 1)` for 16kHz PCM microphone capture. | **RESOLVED**: Migrated primary 16kHz mono PCM capture to off-main-thread `AudioWorkletNode` (`public/pcm-capture-worklet.js`, processor `pcm-capture-processor`), paired with a gapless 24kHz PCM playback queue (`computeNextPlayTime`), barge-in interruption (`stopAllPlayback`), `goAway` graceful session rotation, and trilingual `?lang=` grounding. A muted-`GainNode` `ScriptProcessorNode` path is retained strictly as a graceful fallback on legacy browsers without `AudioWorklet`. |

---

## 4. Wave 1–3 Enhancement Flywheel Verification & Release Readiness

- **Canonical Data & Resilience (Wave 1A/1B)**: Unified 18-station metadata in [`src/data/stations.ts`](../src/data/stations.ts), 6-corridor momentum & ecological impact engine in [`src/services/corridorIntelligence.ts`](../src/services/corridorIntelligence.ts), Smart Rideability Weather Engine (`0–100` score, Best 2-Hour Ride Window, gear tips, 10-min SWR cache) in [`src/services/weatherEngine.ts`](../src/services/weatherEngine.ts), and BFF endpoints `/api/healthz`, `/api/corridors`, `/api/export.csv` (RFC-4180 formula-injection safe).
- **Trilingual UX, Map 2.0 & Voice 2.0 (Wave 2A/2B/2C)**: Complete `EN`/`FR`/`NL` i18n parity (`122` keys per locale), WCAG AA landmarks (skip-to-content, `aria-current="page"`, keyboard-operable cards, layered `Escape` handling, `:focus-visible`), Corridor Map 2.0 + Flow Intensity Heatmap + Head-to-Head Station Duel, Interactive Analytics Explorer, and Gracq Voice 2.0 (`AudioWorkletNode` + gapless PCM queue).
- **Offline Verification Gate (Wave 1C/3A)**: `npm run lint`, `npm test` (including `tests/e2eIntegration.test.ts` booting Express on `127.0.0.1:0` and `tests/evalFlywheel.test.ts`), `npm run build`, and `trivy fs --scanners secret --exit-code 1 .` run completely offline at `$0` external API cost.
