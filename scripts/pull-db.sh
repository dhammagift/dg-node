#!/usr/bin/env bash
# Installs the search database built on GitHub (.github/workflows/build-db.yml, release db-latest):
# download, verify, swap into the prod checkout, restart. The build itself does not run on the
# server — it needs more free memory than the box has.
#
# Usage: scripts/pull-db.sh [--app [--packs]] [--force]
#   (no flag)  the sites' database only — dg.db, used by /search and the reader
#   --app      also the offline library the app/PWA downloads (siteroot/mobile-data), without AI rows. A new archive
#              means every offline user is told to download ~200 MB again, so this goes out rarely —
#              owner: every 2 weeks to a month, not on each translation change.
#   --packs    the packs the release carries (packs-manifest.json last). Alone it touches nothing else in mobile-data:
#              the common offline base (dg.db.gz, db-manifest.json) is frozen for the old apps (SERVER_OPS, 2026-11-04),
#              and new apps and the PWA take only packs (Trello 6dmTyFU3). With --app: the common base as well.
#   --force    install even if this build_id is already installed
#
# Since 2026-11-01 dg-node-test has its own dg.db (it was a symlink to prod's). The previous one
# stays next to it as dg.db.prev — to roll back, swap the two files back and restart.
set -euo pipefail

APP=0; FORCE=0; WANT_PACKS=0
for a in "$@"; do
    case "$a" in
        --app) APP=1 ;;
        --force) FORCE=1 ;;
        --packs) WANT_PACKS=1 ;;
        *) echo "unknown option $a" >&2; exit 2 ;;
    esac
done

PROD="${DG_PROD_DIR:-/var/www/dg-node-prod}"
URL="${DG_DB_URL:-https://github.com/dhammagift/dg-node/releases/download/db-latest}"
# One run at a time: a second one (by hand during cron) would move the just installed database over dg.db.prev.
# -o: the lock is not handed to children, pm2 may outlive this script.
if [ -z "${PULL_DB_LOCKED:-}" ]; then
    RC=0; PULL_DB_LOCKED=1 flock -n -E 75 -o "$PROD" bash "$0" "$@" || RC=$?
    [ "$RC" != 75 ] || echo "another pull-db.sh is running, nothing done" >&2
    exit "$RC"
fi
cd "$PROD"

# Same filesystem as dg.db, so the final mv is an atomic rename, not a 600 MB copy.
TMP="$(mktemp -d "$PROD/.db-pull.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

curl -fsSL -o "$TMP/db-manifest.json" "$URL/db-manifest.json"
field() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$1" "$2"; }
db_build() { python3 -c 'import sqlite3,sys; print(sqlite3.connect("file:"+sys.argv[1]+"?mode=ro", uri=True).execute("select value from meta where key=\"build_id\"").fetchone()[0])' "$1" 2>/dev/null || echo none; }

NEW="$(field "$TMP/db-manifest.json" build_id)"
CUR="$(db_build dg.db)"
APP_BUILD="$(field siteroot/mobile-data/db-manifest.json build_id 2>/dev/null || echo none)"
# Releases since packs carry the offline copy apart (app-*); an older one only has dg.db.gz for both.
APP_SPLIT=0
# Only «no such file» means an old release: on any other failure the server's own database, AI rows included, went to the apps.
if [ "$APP" = 1 ]; then
    CODE="$(curl -sSL -o "$TMP/app-db-manifest.json" -w '%{http_code}' "$URL/app-db-manifest.json" || true)"
    case "$CODE" in
        200) APP_SPLIT=1 ;;
        404) ;;
        *) echo "app: app-db-manifest.json did not come (HTTP $CODE) — nothing installed, try again" >&2; exit 1 ;;
    esac
fi
APP_NEW="$NEW"; [ "$APP_SPLIT" = 1 ] && APP_NEW="$(field "$TMP/app-db-manifest.json" build_id)"
APP_DAYS="$(( ( $(date +%s) - $(stat -c %Y siteroot/mobile-data/db-manifest.json 2>/dev/null || date +%s) ) / 86400 ))"
echo "app archive: build $APP_BUILD, published $APP_DAYS day(s) ago"
# --packs: the release's packs list against the published one (same build_id = nothing to do for packs)
PACKS_NEW=none; PACKS_CUR="$(field siteroot/mobile-data/packs-manifest.json build_id 2>/dev/null || echo none)"
if [ "$WANT_PACKS" = 1 ]; then
    if curl -fsSL -o "$TMP/packs-manifest.json" "$URL/packs-manifest.json"; then
        PACKS_NEW="$(field "$TMP/packs-manifest.json" build_id)"
        echo "packs: release $PACKS_NEW, published $PACKS_CUR"
    else
        rm -f "$TMP/packs-manifest.json"; PACKS_NEW="$PACKS_CUR"
        echo "packs: packs-manifest.json did not come — the published packs stay" >&2
    fi
fi
if [ "$NEW" = "$CUR" ] && [ "$FORCE" = 0 ] && { [ "$APP" = 0 ] || [ "$APP_BUILD" = "$APP_NEW" ]; } \
   && { [ "$WANT_PACKS" = 0 ] || [ "$PACKS_NEW" = "$PACKS_CUR" ]; }; then
    echo "already on build $CUR"
    exit 0
fi

# The GitHub build only sees what is committed and pushed in offline-data. Translation edits still
# sitting in the server's working tree would be rolled back by installing it (2026-09-14: 93 ru/o
# files) — refuse, also when run from cron.
OFFLINE_DATA="${DG_OFFLINE_DATA_DIR:-/var/www/offline-data}"
if [ -d "$OFFLINE_DATA/.git" ]; then
    git -C "$OFFLINE_DATA" fetch -q origin 2>/dev/null || true
    DIRTY="$(git -C "$OFFLINE_DATA" status --porcelain -- dhammagift | wc -l)"
    UNPUSHED="$(git -C "$OFFLINE_DATA" rev-list --count '@{u}..HEAD' 2>/dev/null || echo 0)"
    if [ "$DIRTY" -gt 0 ] || [ "$UNPUSHED" -gt 0 ]; then
        echo "offline-data: $DIRTY uncommitted file(s), $UNPUSHED unpushed commit(s) — commit and push the translations first, then wait for the next build" >&2
        exit 1
    fi
fi

FREE_MB="$(df -Pm "$PROD" | awk 'NR==2 {print $4}')"
NEED_MB=1500; [ "$APP_SPLIT" = 1 ] && NEED_MB=2100   # + the offline copy and the packs, ~250 MB gz each
if [ "$FREE_MB" -lt "$NEED_MB" ]; then
    echo "need ~$((NEED_MB / 100))00 MB free on $(df -P "$PROD" | awk 'NR==2 {print $6}'), have ${FREE_MB} MB" >&2
    exit 1
fi

echo "downloading build $NEW (installed: $CUR)"
curl -fsSL -o "$TMP/dg.db.gz" "$URL/dg.db.gz"
curl -fsSL -o "$TMP/sutta_words.txt" "$URL/sutta_words.txt"
gunzip -c "$TMP/dg.db.gz" > "$TMP/dg.db"

SHA="$(sha256sum "$TMP/dg.db" | cut -d' ' -f1)"
if [ "$SHA" != "$(field "$TMP/db-manifest.json" sha256)" ]; then
    echo "sha256 mismatch — not installing" >&2
    exit 1
fi
if [ "$(db_build "$TMP/dg.db")" != "$NEW" ]; then
    echo "build_id inside the database does not match the manifest — not installing" >&2
    exit 1
fi

if [ "$NEW" != "$CUR" ] || [ "$FORCE" = 1 ]; then
    # Swap: the WAL/SHM files belong to the old database and must move with it, or SQLite would
    # apply them to the new one on the next open.
    if [ -f dg.db ]; then mv -f dg.db dg.db.prev; fi   # none on a new host
    [ -f dg.db-wal ] && mv -f dg.db-wal dg.db.prev-wal
    [ -f dg.db-shm ] && mv -f dg.db-shm dg.db.prev-shm
    mv "$TMP/dg.db" dg.db
    # only the sites this box runs: a reserve may have dg-prod alone (f3), and pm2 restart fails on a missing name
    for p in dg-prod test; do pm2 describe "$p" >/dev/null 2>&1 && pm2 restart "$p" >/dev/null; done
    echo "sites: installed build $NEW (previous $CUR kept as dg.db.prev)"
    # tell Yandex/Bing the texts changed; the restarted server rebuilds the sitemap first
    # ponytail: announces every sitemap URL, not only the changed ones — a per-text diff of builds if the engines ever object
    (sleep 60; node scripts/indexnow-ping.js) || echo "IndexNow ping failed (see above)" >&2
fi

# The packs: files first, packs-manifest.json last (it switches readers to them). Versioned names, so a URL never serves
# two contents; a pack the new list drops goes a day after it left (build-search-db.js publishPacks, same rule).
# Uses $TMP/packs-manifest.json fetched above; sets PACKS=1 when published.
PACKS=0
publish_packs() {
    [ "$WANT_PACKS" = 1 ] && [ -f "$TMP/packs-manifest.json" ] || return 0
    local MD=siteroot/mobile-data
    mkdir -p "$MD/packs"
    PACKS=1
    python3 -c 'import json,os,sys
for p in json.load(open(sys.argv[1]))["packs"]: print(p["id"], os.path.basename(p["url"]), p["sha256_gz"])' "$TMP/packs-manifest.json" |
    while read -r id name sha; do
        # A name is the rows' hash (build_id), but each CI build gzips its own bytes (meta built_at): a name already
        # published keeps its file - one URL, one content - and the manifest takes that file's numbers (packs-check below).
        [ -f "$MD/packs/$name" ] && continue
        curl -fsSL -o "$TMP/$name" "$URL/pack-$id.db.gz"
        if [ "$(sha256sum "$TMP/$name" | cut -d' ' -f1)" != "$sha" ]; then
            echo "packs: $id sha256 mismatch (release mid-upload?) — not published" >&2
            exit 1
        fi
        mv -f "$TMP/$name" "$MD/packs/$name"
    done || exit 1
    # The new list against every file it names, before it goes live: a kept file's numbers go into it, a missing one
    # stops the publish. The skip alone left new numbers on old files: "the downloaded pack has the wrong size" (2026-11-07).
    node scripts/packs-check.js "$MD" --manifest="$TMP/packs-manifest.json" --fix || exit 1
    BEFORE="$(python3 -c 'import json,os,sys
print(" ".join(os.path.basename(p["url"]) for p in json.load(open(sys.argv[1]))["packs"]))' "$MD/packs-manifest.json" 2>/dev/null || true)"
    KEEP="$(python3 -c 'import json,os,sys
print(" ".join(os.path.basename(p["url"]) for p in json.load(open(sys.argv[1]))["packs"]))' "$TMP/packs-manifest.json")"
    mv -f "$TMP/packs-manifest.json" "$MD/packs-manifest.json.tmp" && mv -f "$MD/packs-manifest.json.tmp" "$MD/packs-manifest.json"
    for f in "$MD"/packs/*; do
        [ -f "$f" ] || continue
        b="$(basename "$f")"
        case " $KEEP " in *" $b "*) continue ;; esac
        case " $BEFORE " in *" $b "*) touch "$f"; continue ;; esac
        find "$f" -mmin +1440 -delete
    done
}

if [ "$APP" = 1 ] && [ "$APP_SPLIT" = 1 ]; then
    # The offline library: files first, manifests last (they announce the build), packs-manifest.json very last
    # (it switches readers to packs). Packs keep the versioned names their manifest gives, so a URL never serves
    # two contents; one the new manifest drops goes a day after it left (build-search-db.js publishPacks, same rule).
    MD=siteroot/mobile-data
    mkdir -p "$MD/packs"
    curl -fsSL -o "$TMP/app-dg.db.gz" "$URL/app-dg.db.gz"
    if [ "$(gunzip -c "$TMP/app-dg.db.gz" | sha256sum | cut -d' ' -f1)" != "$(field "$TMP/app-db-manifest.json" sha256)" ]; then
        echo "app: sha256 mismatch — offline library not published" >&2
        exit 1
    fi
    mv -f "$TMP/app-dg.db.gz" "$MD/dg.db.gz.tmp" && mv -f "$MD/dg.db.gz.tmp" "$MD/dg.db.gz"
    mv -f "$TMP/app-db-manifest.json" "$MD/db-manifest.json.tmp" && mv -f "$MD/db-manifest.json.tmp" "$MD/db-manifest.json"
    publish_packs
    echo "app: published offline build $APP_NEW$([ "$PACKS" = 1 ] && echo ' with packs') — offline users will be offered the new download"
elif [ "$APP" = 1 ]; then
    # A release from before the split: its dg.db.gz serves both. Archive first, manifest last (it announces the build).
    mkdir -p siteroot/mobile-data
    mv "$TMP/dg.db.gz" siteroot/mobile-data/dg.db.gz.tmp && mv -f siteroot/mobile-data/dg.db.gz.tmp siteroot/mobile-data/dg.db.gz
    mv "$TMP/db-manifest.json" siteroot/mobile-data/db-manifest.json.tmp && mv -f siteroot/mobile-data/db-manifest.json.tmp siteroot/mobile-data/db-manifest.json
    echo "app: published build $NEW — offline users will be offered the new download"
else
    publish_packs
    [ "$PACKS" = 1 ] && echo "packs: published $PACKS_NEW (the common offline base left on $APP_BUILD, frozen)"
    echo "app archive left on build $APP_BUILD ($APP_DAYS day(s) old)"
fi

# sutta_words.txt is tracked in git — not overwritten here, only reported, so the checkout stays clean.
if ! cmp -s "$TMP/sutta_words.txt" public/overrides/texts/sutta_words.txt; then
    echo "note: public/overrides/texts/sutta_words.txt differs from this build — commit the new one"
    cp "$TMP/sutta_words.txt" "$PROD/.sutta_words.from-$NEW.txt"
fi
