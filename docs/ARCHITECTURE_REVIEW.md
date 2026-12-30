# Architecture, Security, FinOps & Reliability Review — Brussels Fast Bike Stats (`fb.netdev.be`)

> **Review Date:** December 30, 2026 (Updated post Wave 6 hardening PRs #16–#48 & release hygiene fixes; reviewed by Jerome CG Paquay (@jpaquay))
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
- **Trilingual UX, Map 2.0 & Voice 2.0 (Wave 2A/2B/2C)**: Complete `EN`/`FR`/`NL` i18n parity (`260+` keys per locale + localized corridor, commune, day, month, weather, gear tip, and momentum mappers), WCAG AA landmarks (skip-to-content, `aria-current="page"`, keyboard-operable cards, layered `Escape` handling, `:focus-visible`), Corridor Map 2.0 + Flow Intensity Heatmap + Head-to-Head Station Duel, Interactive Analytics Explorer, and Gracq Voice 2.0 (`AudioWorkletNode` + gapless PCM queue).
- **Wave 4 Performance, Map Resilience, Markdown Hardening & GA4 Consent Telemetry (2026-12-24, Jerome CG Paquay `@jpaquay`)**:
  - **Maps & CSP Tightening**: Removed unused `/api/maps-loader.js` script from `index.html`, removed `https://maps.googleapis.com` from `firebase.json` CSP `script-src`, and removed CARTO (`cartocdn.com`) from `MapTab.tsx` in favor of localized Google Maps (`&hl=${lang}`), Google Satellite, and OpenStreetMap (`tile.openstreetmap.org`) with automatic single-hop `tileerror` failover and XSS-escaped SVG marker labels (`escapeHtml`).
  - **Lazy Bundle Splitting & Motion Polish**: Split `MapTab`, `AnalyticsTab`, `HelpTab`, `DocsTab`, `CounterDetails`, and `ShareSnapshotModal` via `React.lazy` + `<Suspense>` (keeping initial `index-*.js` at `368.91 kB` / `112.99 kB` gzip while deferring `vendor-charts` `413.98 kB` and `vendor-maps` `158.65 kB`), wrapped app in `<MotionConfig reducedMotion="user">`, and added `@custom-variant dark (&:where(.dark, .dark *));` in `src/index.css` so Tailwind v4 `dark:*` utilities track `<html class="dark">` across all OS preferences.
  - **ReactMarkdown Link Hardening**: Added `isSafeMarkdownHref` + `MARKDOWN_COMPONENTS` in `src/App.tsx` allowing only `http:`, `https:`, and `mailto:` links with `target="_blank" rel="noopener noreferrer"`.
  - **Privacy-First GA4 Telemetry (`nd-analytics.js` v3.2 + `src/services/analytics.ts`)**: Enforced Basic Consent Mode v2 default-deny (zero Google beacons before Accept), zero-`innerHTML` localized EN/FR/NL cookie banner (`window.ndSetLang`), shared context (`ui_lang`, `ui_theme`, `tab_name` via `window.ndSetContext`), strict event/param allow-lists with raw-search redaction (`'active'`/`'cleared'`), `sw.js` `v2` cache-busting bypassing `/nd-analytics.js` and `/sw.js`, and dead `public/gtag-init.js` removal verified by `tests/i18nAndAnalytics.test.ts`.
- **Offline Verification Gate (Wave 1C/3A/4 Historical Baseline)**: `npm run lint` (`0` errors), `npm test` (`69/69` passing across 18 suites at Wave 4, including `tests/e2eIntegration.test.ts`, `tests/i18nAndAnalytics.test.ts`, and `tests/evalFlywheel.test.ts`), `npm run build`, and headless Chrome VQA (`0` console/page/CSP errors) run at `$0` external LLM cost. (See Section 6 for the current Track 4 PR #11–#15 baseline of `108/108` passing across 23 suites.)

---

## 5. Wave 5 Security, Supply-Chain & Cloud Run Posture Audit (`2026-12-28` — `@sec-redteam` / Jerome CG Paquay `@jpaquay`)

1. **Backend Bundle & Source Map Isolation (`dist-server/server.cjs`)**:
   - Separated backend build output from Firebase Hosting's `dist/` public directory (`dist-server/server.cjs`, no production `.map`), added `server.cjs`, `server.cjs.map`, and `**/*.map` to `firebase.json` `hosting.ignore`, and added live exposure checks to `scripts/audit_live_site.ts`.
2. **Zero-CDN CSP & Self-Hosted Swagger UI**:
   - Vendored `swagger-ui-dist@5.36.0` static assets (`swagger-ui.css`, `swagger-ui-bundle.js`, `swagger-ui-standalone-preset.js`) under `public/vendor/swagger-ui/`, extracted `/docs` custom styles to `/api-docs/swagger.css` (and removed duplicate outer `<main>` from `renderSwaggerHtml()`), removed `https://unpkg.com` and unused `fonts.googleapis.com` / `fonts.gstatic.com`, pinned `style-src-elem` exclusively to `'self'` plus the single verified Swagger SVG inline-style hash (`'sha256-RL3ie0nH+Lzz2YNqQN83mnU0J1ot4QL7b99vMdIX99w='`), tightened `img-src`/`connect-src`, and added `worker-src 'self'`, `manifest-src 'self'`, and `media-src 'self' blob:`.
3. **Fastly Edge IP Unwrapping & Guardrail Hardening (`server.ts`)**:
   - Added Fastly CIDR-verified XFF unwrapping (`isTrustedFastlyProxyIp`) in `getClientIp()` so Belgian users behind the same Firebase Hosting Fastly PoP no longer collide on per-IP FinOps quotas while direct `.run.app` XFF spoofing remains blocked.
   - Note on `.run.app` direct access: Because Firebase Hosting classic `run` rewrites use Cloud Run's public `allUsers` ingress, HTTP headers inside `server.ts` alone can be spoofed by off-path callers hitting `*.run.app` directly; full network isolation requires either `--no-default-url` (verify Hosting rewrite compatibility) or an External App LB + Serverless NEG with `--ingress=internal-and-cloud-load-balancing`.
   - Hardened `/live` WebSocket (`isAuthorizedProxyRequest` host guard, `45s` idle timeout, `25s` ping/pong heartbeat, `40 frames/s` rate cap, invalid-frame disconnect, upstream `onerror`/`onclose` cleanup), `/api/admin/backfill` (`5 req/15m` brute-force limit + SHA-256 `timingSafeEqual`), cache-first `publicAgentGuard` quota charging + `/api/image` 5/day cap & cache, JSON `400`/`413` body-parser error handling, `compression`, strict CORS `OPTIONS`, `/bike/api/counts` & `/api/bike-history-query` `400` validation, and leading-whitespace/Unicode CSV formula neutralization.
4. **Supply-Chain, Distroless Container, A11y & Performance Hardening**:
   - Moved Vite-bundled frontend libraries to `devDependencies`, removed unused `firebase-admin`/`dotenv`, upgraded `firebase-functions` off `-rc` to `^7.4.1`, eliminated `es-toolkit` (`GHSA-mc5p-3gj7-h877`) from production `node_modules` (`npm audit --omit=dev` = `0`), pinned `Dockerfile` base images by SHA-256 digest with `npm ci --ignore-scripts`, bounded `public/sw.js` `API_CACHE` (40 entries, 1h TTL) + SWR for unhashed static files, and aligned `deploy.sh` with live Cloud Run (`cloud-run-source-deploy`, `sa-bbbc-backend`, Direct VPC Egress `vpc-netdev-shared`, `--cpu-boost`, `--max-instances=20`, `GCP_PROJECT_ID`, `GCS_HISTORY_BUCKET`).
   - Enforced WCAG 2.2 AA (`0` axe-core violations across 17 views, `useFocusTrap` excluding `tabIndex < 0` roving tabs, synchronous `Escape` close on all modals, `>=4.5:1` contrast, `sr-only` chart tables & station quick-jump names) and slashed initial JS/asset weight (Desktop Perf `100`, Mobile Perf `96`, `76/76` tests at Wave 5).

---

## 6. Track 4 Verification Suites & Resilience Hardening (PRs #11–#15, `2026-12-29`)

Subsequent to Wave 5, direct Live Voice WS routing (`5bbeabd`: `/api/voice-config`, default `GEMINI_LIVE_MODEL=gemini-live-1`), Swagger `validatorUrl: null` (`4c3a40f`), distroless nonroot runner isolation (`56b6c35`, `Dockerfile`), and the `es-toolkit >= 1.53.1` override (`250fe46`, `package.json`), Track 4 PRs #11–#15 added deterministic regression coverage and deep hardening across backend, services, hooks, and UI drawers/modals:

1. **CSP, Security Headers, Swagger `validatorUrl`, PWA & ARIA Checks (PR #11 — `tests/securityPwaA11y.test.ts`)**:
   - Verifies live `server.ts` response headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Cross-Origin-Resource-Policy: same-origin`, absent `X-Powered-By`, HSTS with `includeSubDomains; preload`, and CSP forbidding `unsafe-eval`).
   - Guards `/api-docs/swagger-init.js` for `validatorUrl: null` (preventing external `validator.swagger.io` calls), validates `public/manifest.webmanifest` icons/shortcuts on disk, and asserts core component ARIA attributes (`aria-label`, `aria-pressed`, `aria-modal`, `role="region"`) plus `src/hooks/useFocusTrap.ts`.
2. **WCAG 2.1 AA Accessibility & Keyboard Navigation Suite (PR #12 — `tests/accessibilityAudit.test.ts`)**:
   - Verifies skip-to-content link (`#main-content`), semantic landmarks (`<header>`, `<main>`, `<nav>`, `role="region"`), ARIA live status announcements, `:focus-visible` and `prefers-reduced-motion` rules in `src/index.css`, and accessible labels on interactive icon buttons across `src/components/*.tsx`.
3. **OpenAPI 3.0 Contract Parity (PR #13 — `src/data/swaggerDocs.ts`, `tests/openapiParity.test.ts`)**:
   - Documents all 16 live `server.ts` API routes in `/api-docs/openapi.json` (adding `/api/bike-history`, `/api/image`, `/api/voice-config`, and `GET /api/admin/backfill` returning `405 Method Not Allowed` with `Allow: POST`).
   - Adds deterministic contract parity tests asserting spec presence and live response codes for `/api/voice-config`, `/api/bike-history`, and `GET /api/admin/backfill`.
4. **Backend, CSV Safety & GracqChatDrawer Hardening (PR #14 — `server.ts`, `src/services/corridorIntelligence.ts`, `src/components/GracqChatDrawer.tsx`)**:
   - **`server.ts`**: Adds `res.headersSent` guards and a final catch-all JSON `500` error handler (never HTML or stack traces); introduces `isUpstreamTimeoutError()` to return `504` on cold upstream timeouts across `/bike/api/counts`, `/api/bike-data`, `/api/bike-devices`, and `/api/bike-history`; adds stale-cache `200` fallback (`X-Data-Source: stale-cache`) on `/api/bike-history`; tightens query/body validation (`request` allow-list, `YYYYMMDD` regex, string `prompt` and `messages[].text`, safe `JSON.stringify` in `/api/stats-analysis`, `typeof` check on `x-admin-token`); enforces `ALLOWED_IMAGE_MIME_TYPES` (`image/png`, `image/jpeg`, `image/webp`) and `502` on missing image payloads; wraps `/api/weather` in `try/catch` returning safe `502` JSON; and rejects non-object/array JSON WebSocket frames via `WS_MAX_INVALID_FRAMES`.
   - **`src/services/corridorIntelligence.ts`**: Extends `FORMULA_TRIGGER_RE` to neutralize leading whitespace, NBSP (`\u00a0`), and BOM (`\ufeff`) preceding `=`, `+`, `-`, `@` (plus leading `\t`/`\r`); guards `neutralizeCsvFormula` against null/non-string inputs; adds safe `CORRIDOR_MAP` fallback, finite `limit` guard in `getTopMovers`, and own-property lookup on validated plain `liveData` objects in `computeCorridorIntelligence`.
   - **`src/components/GracqChatDrawer.tsx`**: Adds request timeout/abort handling via `AbortController` (`activeRequestRef`, `fetchWithTimeout`, unmount cleanup), marks error bubbles with `isError` and excludes them from `/api/chat` history payloads, adds `getSafeApiMessage()`, and exports pure helpers (`isSafeMarkdownHref`, `isSafeMarkdownImageSrc`, `isSafeGeneratedImageUrl`, `buildChatPayloadMessages`, `formatSafeMapUrlsSection`, `safeParseJson`). Covered by `tests/server.test.ts`, `tests/corridorIntelligence.test.ts`, and `tests/gracqChatDrawer.test.ts`.
5. **Storage, Weather, Analytics, Hooks & Modal Resilience (PR #15)**:
   - **`src/services/historyStorage.ts`** (`tests/historyStorage.test.ts`): Adds `isPlainRecord()` validation for disk/GCS/live JSON, `toNonNegFinite()` guards against `NaN`/`Infinity`/negative/string counts, `finally` timer cleanup around the 3s `AbortController`, `trimStart()` before JSON detection, and atomic temp-file + rename disk cache writes with temp-file cleanup on failure.
   - **`src/services/weatherEngine.ts`** (`tests/weatherEngine.test.ts`): Hardens `toFiniteNumber()` to treat `null`, empty strings, booleans, and `NaN` as missing rather than `0`; clamps/sanitizes all inputs in `computeRideabilityScore()` and `computeBestRideWindow()`; and refuses to cache non-object or array HTTP `200` Open-Meteo payloads.
   - **`src/services/analytics.ts`** (`tests/i18nAndAnalytics.test.ts`): Guards `sanitizeAnalyticsValue()` and search-filter redaction against non-finite numbers, objects, functions, and symbols; wraps `window.ndTrack` and `window.ndSetContext` calls in `try/catch` so telemetry errors never disrupt user interactions.
   - **`src/hooks/useFocusTrap.ts`** (`tests/modalsAndFocusTrap.test.ts`): Tracks stacked nested modals (`activeTrapStack`, `getActiveFocusTrapDepth()`), excludes `[inert]` / `[aria-hidden="true"]` descendants, guards `event.defaultPrevented` and IME `event.isComposing`, wraps focus calls in `safeFocus()`, and cancels pending focus-restore `requestAnimationFrame` callbacks (`restoreRafRef`).
   - **`src/hooks/useLiveVoice.ts`** (`tests/useLiveVoice.test.ts`): Avoids permanently caching transient `/api/voice-config` failures, guards `window` access, clamps `NaN`/`Infinity` PCM samples to `0` in `float32ToPcm16()`/`pcmToBase64()`, catches malformed payloads in `base64ToPcmFloat32()`, and sanitizes non-finite inputs in `computeNextPlayTime()`.
   - **`src/components/ShareSnapshotModal.tsx` & `src/components/StationDuelModal.tsx`** (`tests/modalsAndFocusTrap.test.ts`): Adds finite-number guards (`safeFinite`, safe `50%` split when combined daily volume is `0`), copy-feedback timer cleanup on close/unmount, deferred `URL.revokeObjectURL` (`1000ms` in `finally`), `controller.signal.aborted` race guards on async fetches, and corrupt-payload resilience in `extractDailyMap()`, `buildFallbackSeries()`, and chart tooltips.
6. **PR #15 Offline Verification Milestone**: At the PR #15 milestone, `npm test` executed `108/108` passing tests across `23` suites (`$0` external API cost), matching `.github/workflows/ci.yml`. See Section 7 for the current PR #48 baseline (`624/624` across `155` suites / `50` test files).

---

## 7. Wave 6 Resilience, Accessibility, Performance & Edge-Case Hardening (PRs #16–#48, `2026-12-29–30`)

Building on PRs #11–#15, PRs #16–#48 systematically hardened every layer of the frontend, service worker, and BFF with deterministic unit/integration coverage:

1. **New Resilience Primitives**:
   - `src/components/ErrorBoundary.tsx` — graceful runtime error fallback isolating UI crashes.
   - `src/services/fetchWithRetry.ts` — bounded retry, `AbortController` timeout/cancellation isolation, body cleanup after transient `503` responses, and `maxDelayMs` capping.
   - `src/services/chartAxis.ts` — finite axis tick bounds handling empty, single-point, and extreme datasets safely.
   - `src/hooks/useKeyboardShortcuts.ts` — guarded global keyboard shortcuts respecting input focus and layered modals.
2. **Server Headers, SW `v4`, Manifest & Edge Security**:
   - **`server.ts`** (PR #47): Moved security header middleware **ahead of `express.json()`** so `400`/`405`/`413`/`415` error payloads (including unsupported charset/encoding and aborted requests) always emit full security headers; tightened Fastly IPv6 CIDR matching; added `parsePositiveIntEnv()`, `toSafeNonNegativeCount()`, and explicit `X-Data-Source`/`Cache-Control`/`Retry-After` response headers.
   - **`public/sw.js` (`v4`) & `firebase.json`**: Added offline/eviction recovery, expired-entry pruning, `no-store`/`private`/`Set-Cookie`/`Vary: *` cache bypasses, and explicit `/manifest.webmanifest` headers (`Content-Type: application/manifest+json; charset=utf-8`, `public, max-age=3600, s-maxage=86400`).
3. **Data Integrity, Concurrency & Prototype-Pollution Safety**:
   - **Single-flight coalescing & ETag/SWR recovery** across API and history storage (`tests/cacheEtagDataHardening.test.ts`).
   - **`src/services/historyStorage.ts`** (PRs #41, #48): Added monotonic `atomicWriteSeq` and `fs.mkdirSync(..., { recursive: true })` inside `writeFileAtomic()`, overflow-safe `addSafeNonNeg()` / `normalizeRoundedCount()`, `MAX_SNAPSHOT_DAY_COUNT` (`10_000_000`) bounds, prototype-pollution key stripping (`__proto__`, `constructor`, `prototype`), and deep inner-element validation for `aggregated-stats-v2.json`.
   - **`src/services/corridorIntelligence.ts`** (PRs #42, #48): Overflow-safe `addSafeCount()`, own-property `CORRIDOR_MAP` lookups, `Symbol`/null-prototype-safe CSV escaping, and `ecoImpact` validation.
   - **`src/services/weatherEngine.ts`** (PRs #40, #47): Sparse hourly index alignment and bounded rideability/forecast parsing.
4. **Accessibility (WCAG 2.2 AA), i18n & Audio/Chat Polish**:
   - Focus-trap guards (`:disabled`, `Ctrl/Alt/Meta+Tab`, nested out-of-order unmount, `rAF` restore cancellation), ARIA live-region announcements, safe external link checks, FR/NL/EN fuzzy search & i18n prototype safety, and `useLiveVoice` / `pcm-capture-worklet.js` cleanup, close idempotency, and PCM sample clamping.
5. **Release & Repository Hygiene (`2026-12-30`)**:
   - Excluded runtime `data/history/aggregated-stats-v2.json` and `data/history/*.tmp*` in both `.gitignore` and `.dockerignore` (guarded by `tests/evalFlywheel.test.ts`).
   - Added an `EXIT` trap (`cleanup_firebaserc`) in `deploy.sh` to automatically restore the sanitized `.firebaserc` template after `firebase target:apply`.
   - Aligned `package.json` `"license"` to `"CC-BY-NC-SA-4.0"` matching `LICENSE.md`.
6. **Current Offline Verification Baseline (`2026-12-30`)**: `npm test` executes **`624/624` passing tests across `155` suites (`50` test files)** alongside `npm run test:eval` (`8/8` passing), `npm run lint` (`0` errors), `npm run build`, and `npm audit` (`0` vulnerabilities) at `$0` external API cost.
