#!/usr/bin/env bash
# Roll over to a second registered connector while applying the reconnect budget.
set -euo pipefail
main_unit=cloudflared.service
temporary_unit=veaix-tunnel-rollover
credentials_file=${1:-/etc/cloudflared/token}
metrics_url=http://127.0.0.1:20241
temporary_metrics=127.0.0.1:20248
bin=$(command -v cloudflared)
target=/etc/systemd/system/cloudflared.service.d/60-veaix-retries.conf
test -r "$credentials_file"
ready() {
  for _ in $(seq 1 24); do
    if curl -fsS --max-time 2 "$1/metrics" | awk '$1=="cloudflared_tunnel_ha_connections" && $2>=4 {up=1} END {exit !up}'; then return 0; fi
    sleep 2
  done
  return 1
}
if test -f "$target" && systemctl show "$main_unit" -p Environment --value | grep -q 'TUNNEL_RETRIES=12'; then
  ready "$metrics_url"
  exit 0
fi
ready "$metrics_url"
systemd-run --quiet --unit="$temporary_unit" --property=Restart=on-failure "$bin" tunnel --no-autoupdate --metrics "$temporary_metrics" --retries 12 run --token-file "$credentials_file"
ready "http://$temporary_metrics"
install -d -m 755 "$(dirname "$target")"
printf '[Service]\nEnvironment=TUNNEL_RETRIES=12\n' > "$target"
systemctl daemon-reload
systemctl restart "$main_unit"
# On failure leave the healthy secondary running for recovery.
ready "$metrics_url"
systemctl stop "$temporary_unit"
printf 'Verified four connections on the primary connector after handover.\n'
