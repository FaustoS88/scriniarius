#!/bin/sh
# Uploads scripts/fixtures/sample.pdf under an id holding /, restarts the whole stack with docker compose down and up, then finds the PDF again
# with the same key and downloads the same bytes from its file route. A restart of the API ends every session, so it checks that the session
# from before answers 401 and signs in again.
# Then makes a stray key of the API and puts the current one in its last week, checks that the setup script replaces the current key and revokes
# both, and restarts the API with the new one.
set -eu
cd "$(dirname "$0")"
set -a; . ../.env; set +a
# Always the local API: this test restarts the local stack, so it checks that stack and not one at API_URL
api=http://localhost:3000
. ./sign-in.sh
os=https://localhost:9200
id="restart/$(date +%s)-$$"
# The id in a URL path
enc="restart%2F${id#restart/}"
old_key=$OPENSEARCH_API_KEY
# The key the running API was started with
api_key=$old_key

# At exit, restarts the API if .env holds a key other than the one it runs with, then signs in again and deletes this run's document through it
cleanup() {
  (set -a; . ../.env; set +a
   [ "$OPENSEARCH_API_KEY" = "$api_key" ] || (cd .. && docker compose up -d api)) || :
  (api_up && . ./sign-in.sh && curl -s -o /dev/null -X DELETE "$api/documents/$enc") || :
}
trap cleanup EXIT

# Waits for the API at its reference page, which needs no session
api_up() {
  n=0
  until command curl -sf -o /dev/null "$api/docs"; do
    n=$((n + 1)); [ "$n" -lt 60 ] || { echo "restart test failed: the API did not answer within two minutes" >&2; exit 1; }
    sleep 2
  done
}

# The HTTP status OpenSearch answers to a request made with this key, 000 when it does not answer
key_status() { curl -sk -o /dev/null -w '%{http_code}' -H "Authorization: ApiKey $1" "$os/" || true; }

curl -sSf -o /dev/null "$api/search/index" -F "id=$id" -F title=sample.pdf -F file=@fixtures/sample.pdf
(cd .. && docker compose down && docker compose up -d --wait)
api_up
s=$(curl -s -o /dev/null -w '%{http_code}' "$api/search?q=aardvark"); [ "$s" = 401 ] || { echo "restart test failed: the session from before the restart answered $s, not 401" >&2; exit 1; }
. ./sign-in.sh
case $(curl -sSf "$api/search?q=aardvark") in *"\"_id\":\"$id\""*) ;; *) echo "restart test failed: the PDF $id was gone after docker compose down and up" >&2; exit 1 ;; esac
curl -sSf "$api/documents/$enc/file" | cmp -s - fixtures/sample.pdf || { echo "restart test failed: the file of $id did not download the same bytes after docker compose down and up" >&2; exit 1; }

# A key an earlier run left behind, and the current key with less than a week left
stray=$(curl -sSfk -u "admin:$OPENSEARCH_INITIAL_ADMIN_PASSWORD" -X POST "$os/_plugins/_security/api/apitokens" -H 'Content-Type: application/json' -d '{
  "name": "scriniarius-backend-stray-'"$$"'", "cluster_permissions": ["cluster:monitor/main"], "duration_seconds": 3600
}' | sed -n 's/.*"token" *: *"\([^"]*\)".*/\1/p')
s=$(key_status "$stray"); [ "$s" = 200 ] || { echo "restart test failed: the stray key answered $s, not 200" >&2; exit 1; }
(umask 077; { grep -v '^OPENSEARCH_API_KEY_EXPIRES=' ../.env; echo "OPENSEARCH_API_KEY_EXPIRES='$(($(date +%s) + 259200))'"; } > ../.env.new && mv ../.env.new ../.env)
./setup-opensearch.sh >/dev/null
set -a; . ../.env; set +a
s=$(key_status "$old_key"); [ "$s" = 401 ] || { echo "restart test failed: the key from before the restart answered $s, not 401" >&2; exit 1; }
s=$(key_status "$stray"); [ "$s" = 401 ] || { echo "restart test failed: the stray key answered $s, not 401" >&2; exit 1; }
s=$(key_status "$OPENSEARCH_API_KEY"); [ "$s" = 200 ] || { echo "restart test failed: the new key answered $s, not 200" >&2; exit 1; }
(cd .. && docker compose up -d --wait)
api_key=$OPENSEARCH_API_KEY
api_up
echo "restart test passed: $id found after docker compose down and up, the key in its last week replaced and every other key revoked"
