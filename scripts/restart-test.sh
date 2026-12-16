#!/bin/sh
# Uploads scripts/fixtures/sample.pdf, restarts the whole stack with docker compose down and up, and finds the PDF again with the same key.
# Then replaces the key with the setup script, checks that the key from before the restart no longer works, and restarts the API with the new one.
set -eu
cd "$(dirname "$0")"
set -a; . ../.env; set +a
# Always the local API: this test restarts the local stack, so it checks that stack and not one at API_URL
api=http://localhost:3000
os=https://localhost:9200
id="restart-$(date +%s)-$$"
old_key=$OPENSEARCH_API_KEY
# The key the running API was started with
api_key=$old_key

# At exit, deletes this run's document with the key .env holds by then, and restarts the API if that key is not the one it runs with
cleanup() {
  (set -a; . ../.env; set +a
   curl -sk -o /dev/null -X DELETE -H "Authorization: ApiKey $OPENSEARCH_API_KEY" "$os/documents/_doc/$id?refresh"
   [ "$OPENSEARCH_API_KEY" = "$api_key" ] || (cd .. && docker compose up -d api))
}
trap cleanup EXIT

api_up() {
  n=0
  until curl -sf -o /dev/null "$api/search"; do
    n=$((n + 1)); [ "$n" -lt 60 ] || { echo "restart test failed: the API did not answer within two minutes" >&2; exit 1; }
    sleep 2
  done
}

# The HTTP status OpenSearch answers to a request made with this key, 000 when it does not answer
key_status() { curl -sk -o /dev/null -w '%{http_code}' -H "Authorization: ApiKey $1" "$os/" || true; }

curl -sSf -o /dev/null "$api/search/index" -F "id=$id" -F title=sample.pdf -F file=@fixtures/sample.pdf
(cd .. && docker compose down && docker compose up -d --wait)
api_up
case $(curl -sSf "$api/search?q=aardvark") in *"\"_id\":\"$id\""*) ;; *) echo "restart test failed: the PDF $id was gone after docker compose down and up" >&2; exit 1 ;; esac

notes=$(./setup-opensearch.sh 2>&1 >/dev/null) || { echo "$notes" >&2; exit 1; }
case $notes in *"not revoked"*) echo "restart test failed: the setup script did not revoke the key from before the restart" >&2; exit 1 ;; esac
set -a; . ../.env; set +a
s=$(key_status "$old_key"); [ "$s" = 401 ] || { echo "restart test failed: the key from before the restart answered $s, not 401" >&2; exit 1; }
s=$(key_status "$OPENSEARCH_API_KEY"); [ "$s" = 200 ] || { echo "restart test failed: the new key answered $s, not 200" >&2; exit 1; }
(cd .. && docker compose up -d --wait)
api_key=$OPENSEARCH_API_KEY
api_up
echo "restart test passed: $id found after docker compose down and up, and the key from before the restart revoked"
