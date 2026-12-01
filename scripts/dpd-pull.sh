#!/usr/bin/env bash
# Keeps the reader's dictionary (public/overrides/js/standalone-dpd) current on a dg-node checkout.
# build-dpd-dictionary.yml commits a new dictionary to main when run with "publish" (by hand), but a server only gets it
# when someone pulls (owner 2026-10-29: the dictionary must be current on every prod, reserve and
# test host). Run from cron after the sync.
#
# Usage: scripts/dpd-pull.sh <checkout> [--test <pm2 name>]
#   prod:   the dictionary always comes (static files, no restart). When it is all that is new, a
#           fast-forward; when other commits wait for a prod rollout, only the dictionary's files are
#           taken from origin/main (owner 2026-11-17: «словарь - это словарь… он должен обновляться»).
#           The rollout's fast-forward later finds those files already as they are on main.
#   --test: a test tree follows main - fast-forward whatever is new and restart its pm2 process
#           if more than the dictionary changed. Uncommitted work in the tree is left alone
#           (git refuses the merge if it would touch it).
set -uo pipefail
DIR=$1; MODE=${2:-}; PM2_NAME=${3:-}
DPD=public/overrides/js/standalone-dpd/
log() { echo "$(date -u +%FT%TZ) $DIR $*"; }
# The dictionary site's word pages for search engines (ddg-ui build-pages.js: the Suttas' definitions, similes, assāda…,
# titles, sitemap) are built from this dictionary's dg-glossary.json; rebuilt on every dictionary update so new terms get
# their pages without anyone running it (owner 2026-11-21: «я думал это автоматом работает для новых статей»).
# Not on a test tree: the dictionary site is served from /var/www/ddg-ui with prod's dictionary.
words() {
    [ "$MODE" = --test ] && return 0
    [ -f /var/www/ddg-ui/build-pages.js ] || return 0
    if (cd /var/www/ddg-ui && DPD_DIR="$DIR/$DPD" node build-pages.js >/dev/null); then log "dictionary word pages rebuilt"; else log "dictionary word pages rebuild FAILED"; fi
}
# The apps' signed list of site files (scripts/site-manifest.js) names the dictionary files by hash: a new dictionary without a new
# list = one file that does not match = the apps take no update at all (owner's phone ran a mixed page, 2026-11-27). Sign again
# where this host signs (F1: configs/local/site-manifest.json + the key); a host without the key copies the signer's list.
resign() {
    [ "$MODE" = --test ] && return 0
    # The Dictionary app's own list (dict.dhamma.gift) names these dictionary files too - its lookup loads them from
    # dhamma.gift. Nobody signed it after a new dictionary: from 2026-11-30 the Dictionary app took no update (2026-12-01).
    if [ -d /var/www/ddg-ui/.git ] && [ -f /root/.secrets/site-manifest-signing.pem ]; then
        if node scripts/site-manifest.js --origin https://dict.dhamma.gift --git /var/www/ddg-ui --out /var/www/ddg-ui/public/app-site-manifest.json \
                --root /=/var/www/ddg-ui/public --root "https://dhamma.gift/assets/=$DIR/public/overrides" >/dev/null; then
            log "dictionary app list signed again"; else log "dictionary app list signing FAILED"; fi
    fi
    local origin
    origin=$(node -e 'try{process.stdout.write(require(process.argv[1]).origin||"")}catch(e){}' "$DIR/configs/local/site-manifest.json")
    if [ -n "$origin" ] && [ -f /root/.secrets/site-manifest-signing.pem ]; then
        if node scripts/site-manifest.js --origin "$origin" >/dev/null; then log "app list signed again"; else log "app list signing FAILED"; fi
    elif [ -n "${MANIFEST_FROM:-}" ]; then
        # e.g. MANIFEST_FROM="ssh -p1000 root@<signer>" in the crontab: take the signer's list once it names this dictionary
        # (its hashes of the dictionary files = ours). Not «signed after our start»: the signer may have pulled the same
        # dictionary hours earlier (F1 17:00 UTC, f3 22:00) and would sign nothing newer that night (2026-11-30).
        for i in $(seq 1 20); do
            if $MANIFEST_FROM "cat $DIR/app-site-manifest.json" > app-site-manifest.json.new 2>/dev/null \
               && node -e 'const fs=require("fs"),c=require("crypto"),h=JSON.parse(JSON.parse(fs.readFileSync(process.argv[1])).signed).hashes,p="/assets/js/standalone-dpd/";
                  const k=Object.keys(h).filter(u=>u.startsWith(p));
                  process.exit(k.length&&k.every(u=>{try{return h[u]===c.createHash("sha256").update(fs.readFileSync(process.argv[2]+u.slice(p.length))).digest("hex")}catch{return false}})?0:1)' \
                  app-site-manifest.json.new "$DPD"; then
                mv app-site-manifest.json.new app-site-manifest.json && log "app list copied from the signer"; return 0
            fi
            sleep 60
        done
        rm -f app-site-manifest.json.new; log "app list NOT copied (the signer signed nothing new in 20 min)"
    fi
}
cd "$DIR" || exit 1
git fetch -q origin main || { log "fetch failed"; exit 1; }
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] && exit 0
git merge-base --is-ancestor HEAD origin/main || { log "not a fast-forward of origin/main, skipped"; exit 0; }
other=$(git diff --name-only HEAD origin/main | grep -v "^$DPD" || true)
if [ -n "$other" ] && [ "$MODE" != --test ]; then
    git diff --quiet origin/main -- "$DPD" && exit 0   # the tree has this dictionary already
    # Since 2026-12-01 the DG entries are a file of their own (dg-glossary.js) that only the new paliLookup.js reads: a host whose
    # code is older keeps its dictionary until the rollout brings both (else the popup would lose the DG entries)
    if git cat-file -e origin/main:${DPD}dg-glossary.js 2>/dev/null && ! grep -q dg_glossary public/overrides/js/paliLookup.js; then
        log "dictionary from $(git rev-parse --short origin/main) waits for a prod rollout (its DG entries need the new paliLookup.js)"; exit 0
    fi
    git checkout origin/main -- "$DPD" || { log "dictionary checkout failed"; exit 1; }
    log "dictionary from $(git rev-parse --short origin/main); $(echo "$other" | wc -l) other files wait for a prod rollout"
    words
    resign
    exit 0
fi
dpd_new=$(git diff --name-only HEAD origin/main -- "$DPD")
git merge -q --ff-only origin/main || { log "ff merge refused (local changes in its way)"; exit 1; }
[ -n "$dpd_new" ] && { words; resign; }
log "now $(git rev-parse --short HEAD)"
if [ -n "$other" ] && [ -n "$PM2_NAME" ]; then pm2 restart "$PM2_NAME" >/dev/null && log "pm2 restart $PM2_NAME"; fi
