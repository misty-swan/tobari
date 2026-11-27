#!/usr/bin/env bash
set -euo pipefail
umask 077

# Idempotently provision core Secret Manager secrets (without printing secret values)
# and the daily JST 00:15 Cloud Scheduler cleanup job calling POST /internal/cleanup.
#
# Usage:
#   GCP_PROJECT_ID=tobari-prod-misty CLOUD_RUN_URL=https://tobari-api-xxxx.a.run.app ./infra/setup-cloud-scheduler.sh

GCP_PROJECT_ID="${GCP_PROJECT_ID:?GCP_PROJECT_ID is required}"
GCP_REGION="${GCP_REGION:-asia-northeast1}"
SCHEDULER_JOB_NAME="${SCHEDULER_JOB_NAME:-tobari-daily-cleanup}"
CLOUD_RUN_URL="${CLOUD_RUN_URL:?CLOUD_RUN_URL is required (e.g. https://api.tobari.app)}"
CLOUD_RUN_URL="${CLOUD_RUN_URL%/}"
if [[ "${CLOUD_RUN_URL}" != https://* ]]; then
  echo "Error: CLOUD_RUN_URL must start with https://" >&2
  exit 1
fi

ensure_secret_generated() {
  local secret_name="$1"
  if ! gcloud secrets describe "${secret_name}" --project="${GCP_PROJECT_ID}" >/dev/null 2>&1; then
    gcloud secrets create "${secret_name}" \
      --project="${GCP_PROJECT_ID}" \
      --replication-policy="automatic" \
      --quiet
    openssl rand -hex 32 | tr -d '\n' | gcloud secrets versions add "${secret_name}" \
      --project="${GCP_PROJECT_ID}" \
      --data-file=- \
      --quiet
    echo "Created and populated secret: ${secret_name}"
  else
    echo "Secret already exists: ${secret_name}"
  fi
}

gcloud services enable cloudscheduler.googleapis.com secretmanager.googleapis.com \
  --project="${GCP_PROJECT_ID}" \
  --quiet

for secret_name in JWT_SECRET IP_HASH_SECRET CLEANUP_BEARER_TOKEN; do
  ensure_secret_generated "${secret_name}"
done

trap 'unset CLEANUP_TOKEN' EXIT
CLEANUP_TOKEN=$(gcloud secrets versions access latest \
  --project="${GCP_PROJECT_ID}" \
  --secret="CLEANUP_BEARER_TOKEN")

TARGET_URI="${CLOUD_RUN_URL}/internal/cleanup"
# 15:15 UTC == 00:15 JST daily
SCHEDULE="15 15 * * *"

if gcloud scheduler jobs describe "${SCHEDULER_JOB_NAME}" \
  --project="${GCP_PROJECT_ID}" \
  --location="${GCP_REGION}" >/dev/null 2>&1; then
  gcloud scheduler jobs update http "${SCHEDULER_JOB_NAME}" \
    --project="${GCP_PROJECT_ID}" \
    --location="${GCP_REGION}" \
    --schedule="${SCHEDULE}" \
    --time-zone="Etc/UTC" \
    --uri="${TARGET_URI}" \
    --http-method=POST \
    --update-headers="Authorization=Bearer ${CLEANUP_TOKEN}" \
    --attempt-deadline=60s \
    --quiet
  echo "Updated Cloud Scheduler job: ${SCHEDULER_JOB_NAME} -> ${TARGET_URI}"
else
  gcloud scheduler jobs create http "${SCHEDULER_JOB_NAME}" \
    --project="${GCP_PROJECT_ID}" \
    --location="${GCP_REGION}" \
    --schedule="${SCHEDULE}" \
    --time-zone="Etc/UTC" \
    --uri="${TARGET_URI}" \
    --http-method=POST \
    --headers="Authorization=Bearer ${CLEANUP_TOKEN}" \
    --attempt-deadline=60s \
    --quiet
  echo "Created Cloud Scheduler job: ${SCHEDULER_JOB_NAME} -> ${TARGET_URI}"
fi
