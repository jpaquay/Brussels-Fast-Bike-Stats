# Engineering Learnings & Operational Notes — `fb.netdev.be`

| Field | Value |
| :--- | :--- |
| **Module** | `Apps/fb.netdev.be` |
| **Primary Region** | `europe-west1` |
| **Author Identity** | `jpaquay+github@gmail.com` |
| **Last Audited** | `2026-12-21` |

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
