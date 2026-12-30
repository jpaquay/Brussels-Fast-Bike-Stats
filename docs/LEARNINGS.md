# Engineering Learnings & Operational Notes — `fb.netdev.be`

| Field | Value |
| :--- | :--- |
| **Module** | `Apps/fb.netdev.be` |
| **Primary Region** | `europe-west1` |
| **Author Identity** | `Jerome CG Paquay (@jpaquay) <jpaquay+github@gmail.com>` |
| **Last Audited** | `2026-12-30` |

---

## 1. Architecture & Operational Learnings

- **Documentation Standard**: Standardized on lowercase `docs/` (`docs/LEARNINGS.md`) and canonical `AGENTS.md` with relative `GEMINI.md -> AGENTS.md` and `CLAUDE.md -> AGENTS.md` symlinks under the 3-Tier Workspace Architecture.
- **Security & FinOps Baseline**: Enforces least-privilege IAM, Secret Manager credential loading, regional anchoring in `europe-west1`, and bounded query/API resource guards.
- **AI Model Baseline**: Targets `Gemini Pro` for agentic reasoning and evaluation workflows and `Gemini Flash` for real-time multimodal synthesis where applicable.

## 2. Wave 1–3 Enhancement Flywheel Learnings

- **Bounded In-Memory Rate-Limit & Cache Maps (`SEC-04`)**: Always wrap per-IP rate-limiter and prompt-dedup `Map` structures in bounded eviction (`setBoundedMap`, `MAX_TRACKED_IPS = 2000`, `MAX_CACHE_ENTRIES = 256`) and derive client IPs from the rightmost trusted `X-Forwarded-For` hop behind GFE/Cloud Run/Firebase Hosting.
- **Off-Main-Thread Voice Capture (`ENG-01`)**: `useLiveVoice.ts` loads `public/pcm-capture-worklet.js` (`AudioWorkletNode`) for 16kHz PCM capture and schedules 24kHz Gemini Live playback chunks on a gapless Web Audio timeline (`computeNextPlayTime`) with immediate barge-in cancellation (`stopAllPlayback`) and proactive `goAway` reconnects.
- **CSV Formula-Injection Defense**: Both backend (`/api/export.csv`) and client-side station/corridor CSV exporters neutralize leading `=`, `+`, `-`, `@`, `\t`, `\r` characters per RFC-4180 CRLF rules to protect spreadsheet users.
- **Layered Modal Escape & Accessibility QA**: When modals nest (e.g., `StationDuelModal` launched inside `CounterDetails`), child `keydown` handlers must call `event.preventDefault()` alongside `event.stopPropagation()`, and top-level `App.tsx` Escape listeners must honor `e.defaultPrevented` so only the topmost dialog closes. Keep off-screen `aria-hidden="true"` drawers `invisible pointer-events-none` to prevent hidden controls from entering the keyboard tab order.
- **Zero-Cost Offline E2E Testing**: Setting `SKIP_STANDALONE_START=1` allows `tests/e2eIntegration.test.ts` and `tests/server.test.ts` to bind the real Express `app` on `127.0.0.1:0` with mocked upstream `fetch` handlers, verifying all BFF routes, OpenAPI specs, accounting invariants, and security headers at `$0` API cost.

## 3. Wave 4 Polish, Telemetry & Tailwind v4 Learnings (`2026-12-24` — Jerome CG Paquay `@jpaquay`)

- **Tailwind CSS v4 Class-Based Dark Mode Requires `@custom-variant dark`**: Without `@custom-variant dark (&:where(.dark, .dark *));` in `src/index.css`, Tailwind v4 compiles every `dark:*` utility under `@media (prefers-color-scheme: dark)` rather than `<html class="dark">`, breaking manual theme toggles whenever the OS preference disagrees.
- **Zero-PII GA4 Consent Gate & 1:1 Allow-List Parity**: `src/services/analytics.ts` and `public/nd-analytics.js` (v3.2) enforce identical event/param allow-lists (verified by `tests/i18nAndAnalytics.test.ts`), redact free-text map searches to `'active'`/`'cleared'`, and hold all Google Analytics requests until explicit user consent (`nd_consent=granted`), with `sw.js` (`v2`) excluding `/nd-analytics.js` and `/sw.js` from cache interception.
- **Tile Provider Resilience & No Unused Maps Loader**: Dropping `<script src="/api/maps-loader.js">` from `index.html` and `https://maps.googleapis.com` from `firebase.json` CSP `script-src` removes an unnecessary blocking script and client-side key exposure while Leaflet serves localized Google Maps (`&hl=${lang}`), Google Satellite, and OpenStreetMap (`tile.openstreetmap.org`) with automatic `tileerror` failover.
- **ReactMarkdown Protocol Allow-List**: Always override Markdown `a` renderers to allow only `http:`, `https:`, and `mailto:` URLs with `target="_blank" rel="noopener noreferrer"`, degrading unsafe schemes to inert `<span>` text.
- **No Fake Telemetry Defaults or Contradictory Totals (`2026-12-24`)**: Removed hardcoded `18.5°C` / `Optimal` / `+24%` / `15,207` fallback values, replaced `0` / `-100%` placeholders with loading/unavailable states, synced Hero + `EcoImpactTicker` on `corridorReport.networkTotals`, added live Open-Meteo & Brussels Mobility `Source · As of` timestamps, and eliminated nested `<button>` cards.

## 4. Wave 5 Security, Supply-Chain & Cloud Run Learnings (`2026-12-28`)

- **Never Emit `esbuild` Server Bundles Inside Vite's `dist/` Hosting Root**: When `firebase.json` points `"public": "dist"`, emitting `dist/server.cjs` and `dist/server.cjs.map` makes the backend bundle and full source map publicly downloadable. Keep server artifacts in `dist-server/` and add `server.cjs*` / `**/*.map` to `firebase.json` `hosting.ignore`.
- **Fastly CDN + Cloud Run GFE `X-Forwarded-For` Unwrapping**: Behind Firebase Hosting (Fastly) -> Cloud Run (GFE), GFE appends Fastly's PoP egress IP as the rightmost XFF hop. Reading `parts[parts.length - 1]` blindly collides all users on the same PoP; unwrap `parts[parts.length - 2]` *only* when the rightmost hop matches Fastly's published CIDR ranges (`isTrustedFastlyProxyIp`) so direct `.run.app` callers cannot spoof XFF.
- **Keep Vite Frontend Dependencies Out of Production `dependencies`**: `Dockerfile` runs `npm prune --omit=dev` and copies `node_modules` into distroless. Keeping `recharts`/`react`/`leaflet` in `dependencies` bloats the Cloud Run image and pulls frontend-only transitive advisories (`es-toolkit`) into `npm audit --omit=dev`.
- **Cloud Run `deploy.sh` Must Preserve SA, VPC Egress & GCS Env Vars**: `historyStorage.ts` disables GCS persistence silently when `GCP_PROJECT_ID`, `GOOGLE_CLOUD_PROJECT`, and `GCS_HISTORY_BUCKET` are all unset; always pass explicit `--service-account`, Direct VPC Egress flags, `--cpu-boost`, and GCS env vars in `deploy.sh`.
- **Focus-Trap Roving Tabs, Synchronous Modal Unmount & Swagger SVG Hash**: `useFocusTrap` must exclude `tabIndex < 0` roving tabs so `Tab` cannot escape when trailing controls are disabled; modals must unmount synchronously on `Escape` (avoid `AnimatePresence` exit delays); and `swagger-ui-standalone-preset.js` injects one inline SVG `<style>` (`'sha256-RL3ie0nH+Lzz2YNqQN83mnU0J1ot4QL7b99vMdIX99w='`) plus its own `<main>` landmark, and requires `validatorUrl: null` to prevent third-party `validator.swagger.io` badge calls.

## 5. Wave 6 Hardening & Release Hygiene Learnings (`2026-12-30`)

- **Ignore Runtime Aggregated Cache & Atomic Temp Files**: `getAggregatedStats()` triggers fire-and-forget `persistCache('aggregated-stats-v2.json', ...)`, which can outlive test `afterEach` cleanup and leave an untracked JSON file inside `data/history/`. Exclude `data/history/aggregated-stats-v2.json` and `data/history/*.tmp*` in both `.gitignore` and `.dockerignore` (guarded by `tests/evalFlywheel.test.ts`) so local test runs and `gcloud builds submit` stay clean while keeping the fixture `data/history/CB1101_20260701_20260728.json` tracked.
- **Auto-Restore Sanitized `.firebaserc` in `deploy.sh`**: `firebase target:apply` rewrites `.firebaserc` with the concrete project ID. Snapshotting `.firebaserc` before `target:apply` and restoring it inside a `trap cleanup_firebaserc EXIT` handler guarantees the working tree stays clean even if a build or deploy fails midway.
- **Apply Security Headers Before Express Body Parsing**: Registering `express.json()` before the security-header middleware causes malformed JSON (`400`), unsupported encoding/charset (`415`), and oversized payload (`413`) responses to return without `CSP`/`HSTS`/`nosniff`/`DENY`. Always mount the security-header & method allow-list middleware first.
- **Monotonic Suffixes in Atomic Disk Writes**: Concurrent disk cache writes within the same millisecond collide if temp filenames rely solely on `Date.now()`. Combine a monotonic sequence counter (`atomicWriteSeq`) with `fs.mkdirSync(..., { recursive: true })` inside `writeFileAtomic()` to prevent ENOENT and clobbered temp files.
