#!/usr/bin/env bash
set -eo pipefail

# Brussels Big Bike Count (bbbc) - Production Deployment Script
# Target Firebase Project: set via FIREBASE_PROJECT_ID (or GCP_PROJECT_ID)
# Target Firebase Hosting Site: bbbc
# Target Domain: fb.netdev.be
# Cloud Run Service: bbbc-backend (europe-west1)

PROJECT_ID="${FIREBASE_PROJECT_ID:-${GCP_PROJECT_ID:?Set FIREBASE_PROJECT_ID or GCP_PROJECT_ID}}"
BUCKET_NAME="${GCS_HISTORY_BUCKET:-${PROJECT_ID}-bike-history}"
SITE_ID="${FIREBASE_SITE_ID:-bbbc}"
REGION="${GCP_REGION:-europe-west1}"
SERVICE_NAME="${CLOUD_RUN_SERVICE:-bbbc-backend}"

echo "=== 🚴 Brussels Big Bike Count Deployment ==="
echo "Project ID: ${PROJECT_ID}"
echo "Hosting Site: ${SITE_ID}"
echo "Region: ${REGION}"

# 1. Local Build & Lint Verification
echo "--> 1. Running lint and production build..."
npm run lint
npm run build

# 2. Firebase Authentication & Project Setup
echo "--> 2. Configuring Firebase Project target..."
firebase use ${PROJECT_ID}
firebase target:clear hosting bbbc || true
firebase target:apply hosting bbbc bigbbc

# 3. Build & Deploy Cloud Run Backend Service
echo "--> 3. Building and deploying Cloud Run backend container (${SERVICE_NAME})..."
gcloud config set project ${PROJECT_ID}
gcloud builds submit --tag gcr.io/${PROJECT_ID}/${SERVICE_NAME}:latest .
gcloud run deploy ${SERVICE_NAME} \
  --image gcr.io/${PROJECT_ID}/${SERVICE_NAME}:latest \
  --region ${REGION} \
  --platform managed \
  --allow-unauthenticated \
  --set-env-vars "NODE_ENV=production,GCP_PROJECT_ID=${PROJECT_ID},GCS_HISTORY_BUCKET=${BUCKET_NAME},GEMINI_MODEL=gemini-2.5-flash,MAX_DAILY_LLM_CALLS=350,APP_URL=https://fb.netdev.be/" \
  --set-secrets "GEMINI_API_KEY=GEMINI_API_KEY:latest,ADMIN_API_TOKEN=ADMIN_API_TOKEN:latest,GOOGLE_MAPS_API_KEY=GOOGLE_MAPS_API_KEY:latest"

gcloud run services add-iam-policy-binding ${SERVICE_NAME} \
  --region ${REGION} \
  --member allUsers \
  --role roles/run.invoker \
  --quiet || echo "⚠️  Invoker IAM binding already active (skipped setIamPolicy)"

# 4. Deploy Static Assets and Rewrites to Firebase Hosting
echo "--> 4. Deploying static frontend and rewrite rules to Firebase Hosting..."
firebase deploy --only hosting:${SITE_ID}

echo "=== ✅ Deployment Complete! ==="
echo "Verify your site at:"
echo "  https://${SITE_ID}.web.app"
echo "  https://fb.netdev.be"
