#!/usr/bin/env bash
# The map's regression checks: build against the stand-in (e2e/stub.mjs), serve it, run the checks one after the other.
#   bash e2e/run.sh [check …]        (default: every e2e/*.mjs check; ports 4981 map, 4997 stub, or E2E_MAP_PORT/E2E_STUB_PORT)
# No live service is asked: the stub is the API and the tile server, and the page refuses every other host.
set -uo pipefail
cd "$(dirname "$0")/.."
MP=${E2E_MAP_PORT:-4981}; SP=${E2E_STUB_PORT:-4997}; OUT=${E2E_OUT:-dist-e2e}
checks=("$@"); [ ${#checks[@]} -gt 0 ] || checks=(guest login sso panel summary why hand stats legend layers bundles axe token ask links settings hints history area actions select keys report sim models ground)
VITE_API_URL=http://127.0.0.1:$SP VITE_TILESERVER_URL=http://127.0.0.1:$SP/tiles VITE_LOGIN_HOST=http://127.0.0.1:$MP \
  pnpm exec vite build --outDir "$OUT" --emptyOutDir --logLevel warn || exit 1
node e2e/stub.mjs "$OUT" "$MP" "$SP" & S=$!
trap 'kill $S 2>/dev/null' EXIT
for _ in $(seq 1 50); do curl -fs "http://127.0.0.1:$SP/__log" >/dev/null 2>&1 && break; sleep 0.2; done
bad=0
for c in "${checks[@]}"; do
  echo "== $c"
  E2E_MAP=http://127.0.0.1:$MP E2E_STUB=http://127.0.0.1:$SP node "e2e/$c.mjs" || bad=$((bad + 1))
done
[ "$bad" = 0 ] && echo "all checks passed" || echo "$bad check(s) failed"
exit "$bad"
