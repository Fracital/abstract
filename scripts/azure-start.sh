#!/usr/bin/env bash
set -euo pipefail
cd /home/site/wwwroot
mkdir -p /home/abstract-data
# Seed once; never replace live data on later deployments.
if [[ -d _seed ]]; then
  for source in _seed/*; do
    [[ -f "$source" ]] || continue
    target="/home/abstract-data/$(basename "$source")"
    [[ -e "$target" ]] || cp "$source" "$target"
  done
fi
export CHAT_DB_PATH=/home/abstract-data/chat.db
export CHAT_SQLITE_JOURNAL_MODE=DELETE
export ai_usage_file=/home/abstract-data/ai-user-token-usage.json
export updates_file=/home/abstract-data/updates.json
exec node server/index.ts
