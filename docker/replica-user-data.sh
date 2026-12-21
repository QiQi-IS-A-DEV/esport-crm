#!/bin/bash
set -eu
touch /etc/esports-crm-replica
# The AMI unit retries failed starts every 30 seconds, including on reboot.
systemctl start --no-block esports-crm.service
deadline=$((SECONDS + 390))
while (( SECONDS < deadline )); do
  if systemctl is-active --quiet esports-crm.service &&
    python3 - <<'PY'
import json
import urllib.request
try:
    with urllib.request.urlopen("http://127.0.0.1/portal-api/readyz", timeout=4) as response:
        ready = response.status == 200 and json.load(response).get("status") == "ready"
except (OSError, ValueError):
    ready = False
raise SystemExit(0 if ready else 1)
PY
  then
    echo "CRM replica ready"
    exit 0
  fi
  sleep 5
done
echo "CRM readiness timeout: inspect journalctl -u esports-crm.service" >&2
exit 1
