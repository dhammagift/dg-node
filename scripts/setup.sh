#!/usr/bin/env bash
# Your own Dhamma.Gift on a Linux or macOS machine (Windows: inside WSL). scripts/start.sh runs this by itself the first
# time; run it again to bring the database up to date. Needs git and curl, nothing else has to be there:
#   1. Node.js - the one on the machine if it is new enough, else an official build into .node/ here (nothing system-wide)
#   2. the npm packages
#   3. the older files the site still uses (icons, styles, scripts) from dhammagift/dg-php, into ../dg-data
#   4. dg.db, the texts, translations and search index: the build that dhamma.gift itself installs, 360 MB to download, 1.1 GB on disk
#   5. the documentation pages (/docs)
#
#   scripts/setup.sh           # all of it; what is already there is left alone
#   scripts/setup.sh --build   # dg.db built here from the texts instead of downloaded (about 3 GB more, 2+ GB of memory)
#   DATA_DIR=/some/path scripts/setup.sh
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${DATA_DIR:-"$REPO_ROOT/../dg-data"}"
BUILD=0; [ "${1:-}" = "--build" ] && BUILD=1
DB_URL="${DG_DB_URL:-https://github.com/dhammagift/dg-node/releases/download/db-latest}"
cd "$REPO_ROOT"

log() { echo "==> $*"; }
die() { echo "setup: $*" >&2; exit 1; }
sha() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

for c in git curl tar gzip; do command -v "$c" >/dev/null || die "$c is needed: install it (Debian/Ubuntu: sudo apt install $c) and run this again"; done

# node:sqlite, through which the server reads dg.db, exists from Node 22.5 on
node_ok() { node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 5) ? 0 : 1)' 2>/dev/null; }
export PATH="$REPO_ROOT/.node/bin:$PATH"
if ! node_ok; then
  case "$(uname -s)" in Linux) os=linux ;; Darwin) os=darwin ;; *) die "no Node.js 22.5+ here; install one from https://nodejs.org and run this again" ;; esac
  case "$(uname -m)" in x86_64|amd64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; *) die "no Node.js 22.5+ here, and no official build for $(uname -m)" ;; esac
  dist=https://nodejs.org/dist/latest-v24.x
  line="$(curl -fsSL "$dist/SHASUMS256.txt" | grep -- "-$os-$arch.tar.gz\$")"
  log "Node.js: ${line##* } into .node/"
  curl -fL --progress-bar -o .node.tgz "$dist/${line##* }"
  [ "$(sha .node.tgz)" = "${line%% *}" ] || { rm -f .node.tgz; die "the Node.js download is damaged, run this again"; }
  rm -rf .node; mkdir .node; tar xzf .node.tgz -C .node --strip-components=1; rm -f .node.tgz
  node_ok || die "the downloaded Node.js does not start on this system; install Node.js 22.5+ yourself and run this again"
fi

log "npm packages"
npm install --no-audit --no-fund --no-update-notifier --loglevel=error

# The repository's siteroot/ links point at dhamma.gift's own folders (/var/www/...); here they point at DATA_DIR.
# skip-worktree: git does not see the change, so `git pull` goes through.
link() { # link <target> <siteroot path>
  git update-index --skip-worktree "siteroot/$2" 2>/dev/null || true
  rm -rf "siteroot/$2"; ln -s "$1" "siteroot/$2"
}
# clone <dir> <url> <sparse patterns...>: the newest state only, and only the files the patterns name
clone() {
  local dir="$1" url="$2"; shift 2
  [ -f "$dir/.git/dg-complete" ] && return
  log "$(basename "$url" .git): files"
  rm -rf "$dir"
  git clone -q --depth 1 --filter=blob:none --no-checkout "$url" "$dir"
  git -C "$dir" sparse-checkout set --no-cone "$@"
  git -C "$dir" checkout -q
  touch "$dir/.git/dg-complete"
}
mkdir -p "$DATA_DIR"; DATA_DIR="$(cd "$DATA_DIR" && pwd)"

clone "$DATA_DIR/dg" https://github.com/dhammagift/dg-php.git '/assets/' '/read/' \
  '!/assets/apk/' '!/assets/example/' '!/assets/texts/devanagari/' '!/assets/texts/th/' '!/assets/texts/words/'
for name in assets read; do link "$DATA_DIR/dg/$name" "$name"; done

if [ "$BUILD" = 1 ]; then
  clone "$DATA_DIR/sc-data" https://github.com/suttacentral/sc-data.git '/sc_bilara_data/' '/structure/'
  clone "$DATA_DIR/offline-data" https://github.com/dhammagift/offline-data.git '/dhammagift/'
  mkdir -p "$DATA_DIR/suttacentral.net"; ln -sfn "$DATA_DIR/sc-data" "$DATA_DIR/suttacentral.net/sc-data"
  link "$DATA_DIR/suttacentral.net" data/suttacentral.net
  link "$DATA_DIR/offline-data/dhammagift" data/dhammagift
  log "building dg.db, a few minutes"
  npm run -s build-search-db
  node test-search-db.js
else
  field() { sed -n "s/.*\"$1\": *\"\{0,1\}\([^\",]*\).*/\1/p" "$2" | head -1; }
  curl -fsSL -o .db-manifest.json "$DB_URL/db-manifest.json"
  want="$(field build_id .db-manifest.json)"
  have="$(node -e 'try { const { DatabaseSync } = require("node:sqlite"); console.log(new DatabaseSync("dg.db", { readOnly: true }).prepare("SELECT value FROM meta WHERE key = ?").get("build_id").value) } catch { console.log("none") }' 2>/dev/null)"
  if [ "$have" = "$want" ]; then log "dg.db: the newest build is here"
  else
    log "dg.db: the texts and the search index, 360 MB"
    # a broken-off download goes on where it stopped; one of an older build starts again
    [ "$(cat .dg.db.gz.build 2>/dev/null)" = "$want" ] || rm -f .dg.db.gz
    echo "$want" > .dg.db.gz.build
    curl -fL --progress-bar --retry 5 -C - -o .dg.db.gz "$DB_URL/dg.db.gz"
    gzip -dc .dg.db.gz > dg.db.new || { rm -f .dg.db.gz dg.db.new; die "the database download is damaged, run this again"; }
    [ "$(sha dg.db.new)" = "$(field sha256 .db-manifest.json)" ] || { rm -f .dg.db.gz dg.db.new; die "the database download is damaged, run this again"; }
    rm -f dg.db-wal dg.db-shm; mv dg.db.new dg.db; rm -f .dg.db.gz .dg.db.gz.build
  fi
  rm -f .db-manifest.json
fi

if [ ! -d dg-docs/.git ]; then
  log "documentation pages"
  git clone -q --depth 1 -b dist https://github.com/dhammagift/dg-docs.git dg-docs
fi

log "ready: scripts/start.sh"
