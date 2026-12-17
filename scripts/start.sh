#!/bin/sh
# Sets up and starts scriniarius: writes the two passwords to .env if they are empty, starts OpenSearch, creates the ingest pipeline, the index
# template and the API key with the setup script, then starts the API and the page. Run it again to start the stack; a run in the key's last week
# or later replaces the key.
set -eu
umask 077
cd "$(dirname "$0")/.."

[ -f .env ] || cp .env.example .env

# Writes NAME='VALUE' to .env, in place of NAME's line or at the end
put() {
  awk -v k="$1" -v v="$2" 'index($0, k "=") == 1 { print k "=\047" v "\047"; done = 1; next } { print } END { if (!done) print k "=\047" v "\047" }' .env > .env.new
  mv .env.new .env
}
random() { od -An -N16 -tx1 /dev/urandom | tr -d ' \n'; }

# Only an empty password is written, so one set by hand, or the one OpenSearch's volume was created with, stays
if [ -z "$(. ./.env; printf %s "${OPENSEARCH_INITIAL_ADMIN_PASSWORD:-}")" ]; then
  # OpenSearch wants upper and lower case, a digit and a symbol
  put OPENSEARCH_INITIAL_ADMIN_PASSWORD "$(random)Aa1!"
  echo "OpenSearch admin password written to .env"
fi
if [ -z "$(. ./.env; printf %s "${SCRINIARIUS_PASSWORD:-}")" ]; then
  put SCRINIARIUS_PASSWORD "$(random)"
  echo "sign-in password written to .env"
fi

# compose prefers a variable exported in the shell over .env, so .env is exported here, and again after the setup may write a new key
set -a; . ./.env; set +a
# Every image is built first, so a failed build stops here, before the setup replaces the key of an API that may be running
docker compose build
docker compose up -d --wait opensearch
# The setup can fail after saving a new key and revoking the old one: start the API with .env anyway, then exit with its status
rc=0; ./scripts/setup-opensearch.sh || rc=$?
set -a; . ./.env; set +a
docker compose up -d
[ "$rc" = 0 ] || exit "$rc"

n=0
until curl -sf -m 5 -o /dev/null http://localhost:3000/docs && curl -sf -m 5 -o /dev/null http://localhost:5173; do
  n=$((n + 1)); [ "$n" -lt 60 ] || { echo "the API or the page is not answering: docker compose logs shows why" >&2; exit 1; }
  sleep 2
done
echo "scriniarius is up on http://localhost:5173. Sign in with SCRINIARIUS_PASSWORD from .env."
