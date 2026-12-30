# Release Checklist — `fb.netdev.be` (Brussels Fast Bike Stats)

| Field | Value |
| :--- | :--- |
| **Portal Domain** | `https://fb.netdev.be` (`bigbbc.web.app`) |
| **Cloud Run Service** | `bbbc-backend` (`europe-west1`) |
| **Firebase Hosting Target** | `hosting:bbbc` -> site resource `bigbbc` |
| **Artifact Registry** | `europe-west1-docker.pkg.dev/${FIREBASE_PROJECT_ID}/cloud-run-source-deploy/bbbc-backend` |
| **Last Updated** | `2026-12-30` |

---

## 1. Pre-Deploy Verification Gate (Local / CI)

Run every check below on a clean branch before building or deploying to production:

```bash
# 1. Clean dependency install (when node_modules is absent or lockfile changed)
npm ci

# 2. TypeScript type-check (zero errors)
npm run lint

# 3. Offline ($0 API cost) unit, BFF, security/CSP, WCAG 2.2 AA, OpenAPI parity, E2E & eval suites (624 tests / 155 suites / 50 test files)
npm test
npm run test:eval   # 8/8 asset, CSP, secret, manifest, SW, deploy.sh & ignore-file checks

# 4. Production Vite SPA + Node 22 CJS server bundle build
npm run build

# 5. Secret scan (must exit 0 with zero findings)
trivy fs --scanners secret --exit-code 1 .

# 6. Confirm clean working tree (no untracked build/temp/secret files)
git status -sb
```

### Pre-Deploy Configuration Audit
- [ ] `server.ts` disables Express fingerprinting (`app.disable("x-powered-by")` + `res.removeHeader("X-Powered-By")`), applies full security headers **before** `express.json()` so `400`/`405`/`413`/`415` JSON errors never lack headers, serves JSON `200` on `/api/healthz` (`Cache-Control: no-store`), and returns safe JSON error payloads (never HTML or stack traces).
- [ ] Security, CSP & PWA regressions pass in `tests/securityPwaA11y.test.ts` and `tests/serverSwWeatherHardening.test.ts` (`CSP` without `unsafe-eval`, `HSTS`, `COOP`, `CORP`, `nosniff`, `DENY`, Swagger `validatorUrl: null`, `public/manifest.webmanifest` icon/shortcut integrity, SW `v4` cache recovery, ARIA/keyboard hooks).
- [ ] WCAG 2.2 AA accessibility & keyboard navigation suites pass (`tests/accessibilityAudit.test.ts`, `tests/useFocusTrap.test.ts`, `tests/modalsShortcutsA11yHardening.test.ts`).
- [ ] OpenAPI 3.0 parity suite passes in `tests/openapiParity.test.ts` covering all 16 documented routes in `src/data/swaggerDocs.ts` (including `/api/bike-history`, `/api/image`, `/api/voice-config`, and `GET /api/admin/backfill` returning `405 Method Not Allowed` with `Allow: POST`).
- [ ] Resilience suites pass for `server.ts`, `src/services/corridorIntelligence.ts` (CSV formula neutralization & overflow guards), `src/components/GracqChatDrawer.tsx`, `src/services/historyStorage.ts` (atomic writes & cache recovery), `src/services/fetchWithRetry.ts`, `src/services/weatherEngine.ts`, `src/services/analytics.ts`, `src/hooks/useFocusTrap.ts`, `src/hooks/useLiveVoice.ts`, `src/components/ShareSnapshotModal.tsx`, and `src/components/StationDuelModal.tsx`.
- [ ] Runtime cache artifacts (`data/history/aggregated-stats-v2.json` and `data/history/*.tmp*`) are excluded in both `.gitignore` and `.dockerignore` (verified by `tests/evalFlywheel.test.ts`).
- [ ] `deploy.sh` snapshots and restores the sanitized `.firebaserc` template via an `EXIT` trap (`cleanup_firebaserc`) so deploys never leave project IDs in the working tree.
- [ ] Backend bundle builds to `dist-server/server.cjs` (isolated from Firebase Hosting's `dist/` public directory); `firebase.json` ignores `server.cjs`, `server.cjs.map`, and `**/*.map` and serves self-hosted `public/vendor/swagger-ui/`.
- [ ] `firebase.json` rewrites `/api/healthz` and `/api/**` to Cloud Run service `bbbc-backend` (`europe-west1`) **before** the `** -> /index.html` SPA catch-all.
- [ ] `firebase.json` serves `/sw.js` (`no-cache, must-revalidate`), `/manifest.webmanifest` (`Content-Type: application/manifest+json; charset=utf-8`, `public, max-age=3600, s-maxage=86400`), and `/nd-analytics.js` (`public, max-age=300, s-maxage=600, stale-while-revalidate=86400`) without `immutable`.
- [ ] Required secrets exist in Google Cloud Secret Manager (`GEMINI_API_KEY`, `ADMIN_API_TOKEN`, `GOOGLE_MAPS_API_KEY`) and are never hardcoded in `.env` or source files.
- [ ] Verify active `gcloud` credentials (e.g., `gcloud auth print-access-token >/dev/null` or `gcloud auth login`) and dry-run deployment commands first:
  ```bash
  FIREBASE_PROJECT_ID="<project-id>" ./deploy.sh --dry-run
  ```
  > If using a local per-repo `.agents/gcloud.env` context file, source it before invoking `deploy.sh` rather than running global `gcloud config set` commands.

---

## 2. Production Deployment (Cloud Run + Firebase Hosting)

> [!CAUTION]
> **Multisite Hosting Guardrail**: This Firebase project hosts multiple sites. **ALWAYS** deploy using the explicit multisite target `--only hosting:bbbc` with `--project "$FIREBASE_PROJECT_ID"`.
> **NEVER** run bare `firebase deploy --only hosting` — it can overwrite unrelated sibling hosting sites in the project.

> [!NOTE]
> Always pass `--quiet` and explicit `--project` / `--region=europe-west1` flags to `gcloud` commands. Never enforce VPC-SC changes without a prior `DRY_RUN` review.

### Option A: Automated Script (Recommended)
```bash
FIREBASE_PROJECT_ID="<project-id>" ./deploy.sh
```

### Option B: Step-by-Step Manual Commands

1. **Bind Firebase Hosting multisite target `bbbc` -> `bigbbc`**:
   ```bash
   export FIREBASE_PROJECT_ID="<project-id>"
   export GCP_REGION="europe-west1"

   firebase target:clear hosting bbbc --project "${FIREBASE_PROJECT_ID}" || true
   firebase target:apply hosting bbbc bigbbc --project "${FIREBASE_PROJECT_ID}"
   ```

2. **Build & push Cloud Run container image to regional Artifact Registry (`europe-west1`)**:
   ```bash
   gcloud builds submit \
     --project="${FIREBASE_PROJECT_ID}" \
     --region="${GCP_REGION}" \
     --tag="${GCP_REGION}-docker.pkg.dev/${FIREBASE_PROJECT_ID}/cloud-run-source-deploy/bbbc-backend:latest" \
     --quiet \
     .
   ```

3. **Deploy Cloud Run backend (`bbbc-backend` in `europe-west1`) with Secret Manager bindings**:
   ```bash
   gcloud run deploy bbbc-backend \
     --project="${FIREBASE_PROJECT_ID}" \
     --image="${GCP_REGION}-docker.pkg.dev/${FIREBASE_PROJECT_ID}/cloud-run-source-deploy/bbbc-backend:latest" \
     --region="${GCP_REGION}" \
     --platform=managed \
     --service-account="sa-bbbc-backend@${FIREBASE_PROJECT_ID}.iam.gserviceaccount.com" \
     --cpu-boost \
     --max-instances=20 \
     --concurrency=80 \
     --cpu=1 \
     --memory=512Mi \
     --allow-unauthenticated \
     --quiet \
     --set-env-vars="NODE_ENV=production,GCP_PROJECT_ID=${FIREBASE_PROJECT_ID},GCS_HISTORY_BUCKET=${FIREBASE_PROJECT_ID}-bike-history,GEMINI_MODEL=gemini-flash-latest,GEMINI_LIVE_MODEL=gemini-live-1,LIVE_WS_URL=wss://bbbc-backend-t6yqhzudmq-ew.a.run.app/live,MAX_DAILY_LLM_CALLS=350,APP_URL=https://fb.netdev.be/" \
     --set-secrets="GEMINI_API_KEY=GEMINI_API_KEY:latest,ADMIN_API_TOKEN=ADMIN_API_TOKEN:latest,GOOGLE_MAPS_API_KEY=GOOGLE_MAPS_API_KEY:latest"
   ```
   > Note: `deploy.sh` also attaches Direct VPC Egress (`--network`, `--subnet`, `--vpc-egress`) and tags images with the short Git SHA.

4. **Deploy static SPA & rewrites to Firebase Hosting target `bbbc` ONLY**:
   ```bash
   firebase deploy --only hosting:bbbc --project "${FIREBASE_PROJECT_ID}"
   ```

---

## 3. Post-Deploy Live Smoke & Security Verification

Immediately after deployment, run the zero-credential, read-only live audit CLI against `https://fb.netdev.be`:

```bash
# Human-readable Markdown table (for PR/release notes)
npx tsx scripts/audit_live_site.ts --base-url https://fb.netdev.be --markdown

# Machine-readable JSON (for CI / automated gates; exits non-zero on any failure)
npx tsx scripts/audit_live_site.ts --base-url https://fb.netdev.be --json

# Targeted endpoint & header checks
curl -fsS https://fb.netdev.be/api/voice-config
curl -fsSI https://fb.netdev.be/manifest.webmanifest | grep -iE '^(HTTP|content-type|cache-control)'
curl -fsS https://fb.netdev.be/api-docs/swagger-init.js | grep -n "validatorUrl"
```

### Required Post-Deploy Assertions (Exit Code `0`)
- [ ] `GET /` returns `HTTP 200` with `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy` (without `unpkg.com` or `unsafe-eval`), `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, and `Cross-Origin-Resource-Policy: same-origin`.
- [ ] `GET /api/healthz` returns `HTTP 200` with `Content-Type: application/json` and valid JSON containing `"status": "ok"` (confirms no SPA `index.html` fallback).
- [ ] `GET /api-docs/swagger-init.js` returns `HTTP 200` and sets `validatorUrl: null` (no external `validator.swagger.io` calls).
- [ ] `GET /server.cjs` and `GET /server.cjs.map` are NOT exposed publicly.
- [ ] No response leaks `x-powered-by: Express`.
- [ ] `GET /nd-analytics.js` and `GET /sw.js` return `HTTP 200` with sane `Cache-Control` headers (not `immutable`).
- [ ] `GET /api/voice-config` returns `HTTP 200` JSON with `wsUrl` pointing to the Cloud Run Live Voice WebSocket endpoint when configured.

### Troubleshooting Common Failures
| Failure Signal | Likely Cause | Fix |
| :--- | :--- | :--- |
| `/api/healthz` returns `200` with `text/html` | Firebase Hosting rewrite missed or Cloud Run serving old image without `/api/healthz` | Verify `firebase.json` rewrites `/api/healthz` & `/api/**` before `**`, redeploy Cloud Run `bbbc-backend` + `firebase deploy --only hosting:bbbc` |
| `x-powered-by: Express` present | Stale Cloud Run container revision still serving traffic | Redeploy `bbbc-backend` from current `main` (`app.disable("x-powered-by")`) |
| `/sw.js` or `/nd-analytics.js` has `immutable` | Hosting header override missing or Cloud Run static fallback hit | Confirm `firebase.json` `headers` rules for `/sw.js` and `/nd-analytics.js` and redeploy `hosting:bbbc` |

---

## 4. Rollback Procedure

If post-deploy smoke checks fail:

1. **Cloud Run (`bbbc-backend`)**: Route 100% traffic back to the last known-good revision:
   ```bash
   gcloud run revisions list \
     --service=bbbc-backend \
     --project="${FIREBASE_PROJECT_ID}" \
     --region=europe-west1 \
     --quiet

   gcloud run services update-traffic bbbc-backend \
     --project="${FIREBASE_PROJECT_ID}" \
     --region=europe-west1 \
     --to-revisions="<PREVIOUS_GOOD_REVISION>=100" \
     --quiet
   ```
2. **Firebase Hosting (`hosting:bbbc`)**: Roll back via Firebase Console (`Hosting -> bigbbc -> Release history -> Rollback`) or redeploy the previous known-good commit with `firebase deploy --only hosting:bbbc --project "${FIREBASE_PROJECT_ID}"`.
3. Re-run `npx tsx scripts/audit_live_site.ts --base-url https://fb.netdev.be --markdown` to confirm recovery.
