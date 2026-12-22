# Release Checklist — `fb.netdev.be` (Brussels Fast Bike Stats)

| Field | Value |
| :--- | :--- |
| **Portal Domain** | `https://fb.netdev.be` (`bigbbc.web.app`) |
| **Cloud Run Service** | `bbbc-backend` (`europe-west1`) |
| **Firebase Hosting Target** | `hosting:bbbc` -> site resource `bigbbc` |
| **Artifact Registry** | `europe-west1-docker.pkg.dev/${FIREBASE_PROJECT_ID}/bbbc/bbbc-backend` |
| **Last Updated** | `2026-12-22` |

---

## 1. Pre-Deploy Verification Gate (Local / CI)

Run every check below on a clean branch before building or deploying to production:

```bash
# 1. Clean dependency install (when node_modules is absent or lockfile changed)
npm ci

# 2. TypeScript type-check (zero errors)
npm run lint

# 3. Offline ($0 API cost) unit, BFF, E2E & eval flywheel suites
npm test
npm run test:eval

# 4. Production Vite SPA + Node 22 CJS server bundle build
npm run build

# 5. Secret scan (must exit 0 with zero findings)
trivy fs --scanners secret --exit-code 1 .

# 6. Confirm clean working tree (no untracked build/temp/secret files)
git status -sb
```

### Pre-Deploy Configuration Audit
- [ ] `server.ts` disables Express fingerprinting (`app.disable("x-powered-by")` + `res.removeHeader("X-Powered-By")`) and serves JSON `200` on `/api/healthz` (`Cache-Control: no-store`).
- [ ] `firebase.json` rewrites `/api/healthz` and `/api/**` to Cloud Run service `bbbc-backend` (`europe-west1`) **before** the `** -> /index.html` SPA catch-all.
- [ ] `firebase.json` serves `/sw.js` (`no-cache, must-revalidate`) and `/nd-analytics.js` (`public, max-age=300, s-maxage=600, stale-while-revalidate=86400`) without `immutable`.
- [ ] Required secrets exist in Google Cloud Secret Manager (`GEMINI_API_KEY`, `ADMIN_API_TOKEN`, `GOOGLE_MAPS_API_KEY`) and are never hardcoded in `.env` or source files.
- [ ] Dry-run deployment commands first:
  ```bash
  FIREBASE_PROJECT_ID="<project-id>" ./deploy.sh --dry-run
  ```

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
     --tag="${GCP_REGION}-docker.pkg.dev/${FIREBASE_PROJECT_ID}/bbbc/bbbc-backend:latest" \
     --quiet \
     .
   ```

3. **Deploy Cloud Run backend (`bbbc-backend` in `europe-west1`) with Secret Manager bindings**:
   ```bash
   gcloud run deploy bbbc-backend \
     --project="${FIREBASE_PROJECT_ID}" \
     --image="${GCP_REGION}-docker.pkg.dev/${FIREBASE_PROJECT_ID}/bbbc/bbbc-backend:latest" \
     --region="${GCP_REGION}" \
     --platform=managed \
     --allow-unauthenticated \
     --quiet \
     --set-env-vars="NODE_ENV=production,GCP_PROJECT_ID=${FIREBASE_PROJECT_ID},GCS_HISTORY_BUCKET=${FIREBASE_PROJECT_ID}-bike-history,GEMINI_MODEL=gemini-2.5-flash,MAX_DAILY_LLM_CALLS=350,APP_URL=https://fb.netdev.be/" \
     --set-secrets="GEMINI_API_KEY=GEMINI_API_KEY:latest,ADMIN_API_TOKEN=ADMIN_API_TOKEN:latest,GOOGLE_MAPS_API_KEY=GOOGLE_MAPS_API_KEY:latest"
   ```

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
```

### Required Post-Deploy Assertions (Exit Code `0`)
- [ ] `GET /` returns `HTTP 200` with `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy`, `Referrer-Policy`, and `Permissions-Policy`.
- [ ] `GET /api/healthz` returns `HTTP 200` with `Content-Type: application/json` and valid JSON containing `"status": "ok"` (confirms no SPA `index.html` fallback).
- [ ] No response leaks `x-powered-by: Express`.
- [ ] `GET /nd-analytics.js` and `GET /sw.js` return `HTTP 200` with sane `Cache-Control` headers (not `immutable`).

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
