#!/usr/bin/env bash
set -euo pipefail

CONTAINER="${XBUDING_CONTAINER:-xbuding-production}"

if [[ "$CONTAINER" != "xbuding-production" && "$CONTAINER" != "xbuding-preview" ]]; then
  echo "Refusing unknown container name: $CONTAINER" >&2
  exit 1
fi

docker exec "$CONTAINER" node scripts/backup.mjs
