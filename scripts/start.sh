#!/usr/bin/env bash
# Starts Dhamma.Gift on this machine, http://localhost:3000. The first start installs what it needs (scripts/setup.sh).
#   scripts/start.sh
#   PORT=3005 scripts/start.sh
# Your own translations: files in my-translations/ (scripts/my-translations.js), taken at every start.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if [ ! -f dg.db ] || [ ! -d node_modules ]; then scripts/setup.sh; fi
export PATH="$PWD/.node/bin:$PATH"
echo "==> http://localhost:${PORT:-3000}  (Ctrl+C stops it)"
exec npm start --silent
