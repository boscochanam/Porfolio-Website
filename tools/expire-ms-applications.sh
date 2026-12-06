#!/usr/bin/env bash
# Take the MS applications view down when its 24-hour TTL ends.
# Idempotent. The 24h stamp lives in src/data/ms-applications.json (expiresAt) and on the page.
set -euo pipefail
export HOME="${HOME:-/home/claw}"
export PATH="/home/claw/.local/bin:/usr/local/bin:/usr/bin:/bin"
cd "$(dirname "$0")/.."

if [ ! -d src/pages/pages/ms-applications ]; then
  echo "ms-applications: already removed"
  exit 0
fi

rm -rf src/pages/pages/ms-applications
rm -rf public/pages/ms-applications
rm -f src/styles/ms-applications.css
rm -f src/data/ms-applications.json src/data/ms-applications-map.json

python3 - <<'PY'
import pathlib, re

p = pathlib.Path("src/data/pages.ts")
s = p.read_text()
s = s.replace("import msApplications from './ms-applications.json';\n", "")
block = re.compile(r"\n  \{\n    slug: 'ms-applications',.*?\n  \},(?=\n)", re.S)
s, n = block.subn("", s)
if n != 1:
    raise SystemExit(f"pages.ts: expected one ms-applications block, found {n}")
p.write_text(s)
PY

npm run build
git add -A -- src/data/pages.ts src/data/ms-applications.json src/data/ms-applications-map.json \
  src/pages/pages/ms-applications src/styles/ms-applications.css public/pages/ms-applications
git commit -m "chore(pages): expire the MS applications view after its 24h TTL"
git push origin main || { git pull --rebase --autostash && git push origin main; }
echo "ms-applications: expired"
