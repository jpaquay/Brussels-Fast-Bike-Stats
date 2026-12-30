#!/usr/bin/env bash
set -euo pipefail

# Brussels Big Bike Count (bbbc) - Production Deployment Script
# Target Firebase Project: set via FIREBASE_PROJECT_ID (or GCP_PROJECT_ID)
# Target Firebase Hosting Site Target: bbbc (multisite hosting:bbbc)
# Target Domain: fb.netdev.be
# Cloud Run Service: bbbc-backend (europe-west1)

DRY_RUN="${DRY_RUN:-false}"

usage() {
  cat <<'EOF'
Usage: deploy.sh [--dry-run] [--help]

Environment variables:
  FIREBASE_PROJECT_ID / GCP_PROJECT_ID  Target GCP/Firebase project ID (required)
  FIREBASE_SITE_ID                      Firebase Hosting target name (default: bbbc)
  FIREBASE_HOSTING_RESOURCE             Firebase Hosting site resource ID (default: bigbbc)
  GCP_REGION                            GCP region for Cloud Run & Artifact Registry (default: europe-west1)
  AR_REPO                               Artifact Registry repository name (default: cloud-run-source-deploy)
  CLOUD_RUN_SERVICE                     Cloud Run service name (default: bbbc-backend)
  GCS_HISTORY_BUCKET                    GCS bucket for historical data (default: <PROJECT_ID>-bike-history)
  GEMINI_MODEL                          Gemini Flash model ID (default: gemini-flash-latest)
  SERVICE_ACCOUNT                       Cloud Run runtime SA (default: sa-bbbc-backend@<PROJECT_ID>.iam.gserviceaccount.com)
  DRY_RUN                               Set to "true" to print planned commands without executing
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run|-n)
      DRY_RUN="true"
      shift
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

PROJECT_ID="${FIREBASE_PROJECT_ID:-${GCP_PROJECT_ID:?Set FIREBASE_PROJECT_ID or GCP_PROJECT_ID}}"
BUCKET_NAME="${GCS_HISTORY_BUCKET:-${PROJECT_ID}-bike-history}"
SITE_ID="${FIREBASE_SITE_ID:-bbbc}"
HOSTING_RESOURCE="${FIREBASE_HOSTING_RESOURCE:-bigbbc}"
REGION="${GCP_REGION:-europe-west1}"
AR_REPO="${AR_REPO:-cloud-run-source-deploy}"
SERVICE_NAME="${CLOUD_RUN_SERVICE:-bbbc-backend}"
IMAGE_TAG="${IMAGE_TAG:-$(git rev-parse --short HEAD 2>/dev/null || date -u +%Y%m%d%H%M%S)}"
IMAGE_URI="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}/${SERVICE_NAME}:${IMAGE_TAG}"
GEMINI_MODEL="${GEMINI_MODEL:-gemini-flash-latest}"
GEMINI_LIVE_MODEL="${GEMINI_LIVE_MODEL:-gemini-live-1}"
LIVE_WS_URL="${LIVE_WS_URL:-wss://bbbc-backend-t6yqhzudmq-ew.a.run.app/live}"
SERVICE_ACCOUNT="${SERVICE_ACCOUNT:-sa-bbbc-backend@${PROJECT_ID}.iam.gserviceaccount.com}"
VPC_NETWORK="${VPC_NETWORK:-projects/netdev-xpn/global/networks/vpc-netdev-shared}"
VPC_SUBNET="${VPC_SUBNET:-projects/netdev-xpn/regions/europe-west1/subnetworks/sb-xpn-ew1-serverless}"
VPC_EGRESS="${VPC_EGRESS:-private-ranges-only}"
MAX_INSTANCES="${MAX_INSTANCES:-20}"

run_cmd() {
  if [[ "${DRY_RUN}" == "true" ]]; then
    printf '[dry-run] %q' "$1"
    shift
    for arg in "$@"; do
      printf ' %q' "$arg"
    done
    printf '\n'
  else
    "$@"
  fi
}

echo "=== 🚴 Brussels Big Bike Count Deployment ==="
echo "Project ID:   ${PROJECT_ID}"
echo "Hosting Site: hosting:${SITE_ID} -> ${HOSTING_RESOURCE}"
echo "Region:       ${REGION}"
echo "Image URI:    ${IMAGE_URI}"
echo "Dry Run:      ${DRY_RUN}"

# 1. Local Build & Lint Verification
echo "--> 1. Running lint and production build..."
run_cmd npm run lint
run_cmd npm run build

# 2. Firebase Multisite Target Enforcement (explicit --project, no global mutation)
# Preserve the sanitized .firebaserc template across deploys (including on failure).
FIREBASERC_PATH="$(pwd)/.firebaserc"
FIREBASERC_BACKUP=""
cleanup_firebaserc() {
  if [[ -n "${FIREBASERC_BACKUP}" && -f "${FIREBASERC_BACKUP}" ]]; then
    cp "${FIREBASERC_BACKUP}" "${FIREBASERC_PATH}"
    rm -f "${FIREBASERC_BACKUP}"
    FIREBASERC_BACKUP=""
  fi
}
trap cleanup_firebaserc EXIT

echo "--> 2. Configuring Firebase Hosting multisite target (hosting:${SITE_ID})..."
if [[ "${DRY_RUN}" == "true" ]]; then
  run_cmd firebase target:clear hosting "${SITE_ID}" --project "${PROJECT_ID}"
else
  if [[ -f "${FIREBASERC_PATH}" ]]; then
    FIREBASERC_BACKUP="$(mktemp)"
    cp "${FIREBASERC_PATH}" "${FIREBASERC_BACKUP}"
  fi
  firebase target:clear hosting "${SITE_ID}" --project "${PROJECT_ID}" || true
fi
run_cmd firebase target:apply hosting "${SITE_ID}" "${HOSTING_RESOURCE}" --project "${PROJECT_ID}"

# 3. Build & Deploy Cloud Run Backend Service via Regional Artifact Registry
echo "--> 3. Building and deploying Cloud Run backend container (${SERVICE_NAME})..."
run_cmd gcloud builds submit \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --tag="${IMAGE_URI}" \
  --quiet \
  .

run_cmd gcloud run deploy "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  --image="${IMAGE_URI}" \
  --region="${REGION}" \
  --platform=managed \
  --service-account="${SERVICE_ACCOUNT}" \
  --network="${VPC_NETWORK}" \
  --subnet="${VPC_SUBNET}" \
  --vpc-egress="${VPC_EGRESS}" \
  --cpu-boost \
  --max-instances="${MAX_INSTANCES}" \
  --concurrency=80 \
  --cpu=1 \
  --memory=512Mi \
  --allow-unauthenticated \
  --quiet \
  --set-env-vars="NODE_ENV=production,GCP_PROJECT_ID=${PROJECT_ID},GCS_HISTORY_BUCKET=${BUCKET_NAME},GEMINI_MODEL=${GEMINI_MODEL},GEMINI_LIVE_MODEL=${GEMINI_LIVE_MODEL},LIVE_WS_URL=${LIVE_WS_URL},MAX_DAILY_LLM_CALLS=350,APP_URL=https://fb.netdev.be/" \
  --set-secrets="GEMINI_API_KEY=GEMINI_API_KEY:latest,ADMIN_API_TOKEN=ADMIN_API_TOKEN:latest,GOOGLE_MAPS_API_KEY=GOOGLE_MAPS_API_KEY:latest"

if [[ "${DRY_RUN}" == "true" ]]; then
  run_cmd gcloud run services add-iam-policy-binding "${SERVICE_NAME}" \
    --project="${PROJECT_ID}" \
    --region="${REGION}" \
    --member=allUsers \
    --role=roles/run.invoker \
    --quiet
else
  gcloud run services add-iam-policy-binding "${SERVICE_NAME}" \
    --project="${PROJECT_ID}" \
    --region="${REGION}" \
    --member=allUsers \
    --role=roles/run.invoker \
    --quiet || echo "⚠️  Invoker IAM binding already active (skipped setIamPolicy)"
fi

# 4. Deploy Static Assets and Rewrites to Firebase Hosting (multisite target)
echo "--> 4. Deploying static frontend and rewrite rules to Firebase Hosting (hosting:${SITE_ID})..."
run_cmd firebase deploy --only "hosting:${SITE_ID}" --project "${PROJECT_ID}"

if [[ "${DRY_RUN}" == "true" ]]; then
  echo "=== ✅ Dry-Run Complete (no changes applied) ==="
else
  echo "=== ✅ Deployment Complete! ==="
fi
echo "Verify your site at:"
echo "  https://${HOSTING_RESOURCE}.web.app"
echo "  https://fb.netdev.be"
