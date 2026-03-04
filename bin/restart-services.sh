#!/bin/bash
# Restart jade-memory services to prevent MCP availability issues.
# Run every 12 hours via cron.
set -euo pipefail

COMPOSE_DIR="/mnt/data/docker/jade-memory"

cd "$COMPOSE_DIR"
docker compose restart jade-knowledge jade-journal
echo "$(date -Iseconds) restarted jade-knowledge and jade-journal"
