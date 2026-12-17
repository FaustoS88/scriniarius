#!/bin/sh
# Creates the attachments ingest pipeline and the documents index template, gives the backend an OpenSearch API key, kept while it has more than
# a week left, otherwise made anew and written to .env without printing it, then revokes every other key of the backend.
set -eu
umask 077
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
os=https://localhost:9200
api=$os/_plugins/_security/api/apitokens
auth="admin:$OPENSEARCH_INITIAL_ADMIN_PASSWORD"

# The backend indexes through this pipeline: it extracts the text of the base64 file in `data`, then drops the base64
curl -sSfk -u "$auth" -X PUT "$os/_ingest/pipeline/attachments" -H 'Content-Type: application/json' -d '{
  "description": "Extract the text of an uploaded file, then drop the base64",
  "processors": [
    {"attachment": {"field": "data", "target_field": "attachment", "indexed_chars": 100000, "ignore_missing": true}},
    {"remove": {"field": "data", "ignore_missing": true}}
  ]
}' >/dev/null || { echo "OpenSearch refused the pipeline: is it up (docker compose up -d), with the password from .env?" >&2; exit 1; }
echo "ingest pipeline attachments ready"

# Strings stay strings in the documents index: a title or file name that looks like a date would otherwise map its field as a date and refuse the next one.
# The template covers an index the API creates on its first upload; the mapping call covers one made before the template.
curl -sSfk -u "$auth" -X PUT "$os/_index_template/documents" -H 'Content-Type: application/json' -d '{
  "index_patterns": ["documents"],
  "template": {"mappings": {"date_detection": false}}
}' >/dev/null || { echo "OpenSearch refused the index template" >&2; exit 1; }
code=$(curl -sk -o /dev/null -w '%{http_code}' -u "$auth" -X PUT "$os/documents/_mapping" -H 'Content-Type: application/json' -d '{"date_detection": false}')
case $code in 200|404) ;; *) echo "OpenSearch answered $code to the mapping of the documents index" >&2; exit 1 ;; esac
echo "index template documents ready"

now=$(date +%s)
life=2592000
id="${OPENSEARCH_API_KEY_ID:-}"
# OpenSearch counts every key it has made, revoked ones too, toward a limit of 100, so a key that works and has more than a week left is kept
if [ -n "${OPENSEARCH_API_KEY:-}" ] && [ -n "$id" ] && [ "${OPENSEARCH_API_KEY_EXPIRES:-0}" -gt $((now + 604800)) ] &&
  [ "$(curl -sk -o /dev/null -w '%{http_code}' -H "Authorization: ApiKey $OPENSEARCH_API_KEY" "$os/")" = 200 ]; then
  echo "API key $id kept; it expires in $(((OPENSEARCH_API_KEY_EXPIRES - now) / 86400)) days"
else
  resp=$(curl -sSfk -u "$auth" -X POST "$api" -H 'Content-Type: application/json' -d '{
    "name": "scriniarius-backend-'"$(date +%Y%m%d%H%M%S)"'",
    "cluster_permissions": ["cluster:monitor/main", "indices:data/write/bulk"],
    "index_permissions": [{"index_pattern": ["documents"], "allowed_actions": ["crud", "manage"]}],
    "duration_seconds": '"$life"'
  }') || { echo "OpenSearch refused the request: run it from the rebuilt image in a fresh container (docker compose down && docker compose up -d)" >&2; exit 1; }
  id=$(printf '%s' "$resp" | sed -n 's/.*"id" *: *"\([^"]*\)".*/\1/p')
  token=$(printf '%s' "$resp" | sed -n 's/.*"token" *: *"\([^"]*\)".*/\1/p')
  [ -n "$id" ] && [ -n "$token" ] || { echo "unexpected response from OpenSearch, no key written" >&2; exit 1; }

  grep -v '^OPENSEARCH_API_KEY' .env > .env.new || true
  printf "OPENSEARCH_API_KEY='%s'\nOPENSEARCH_API_KEY_ID='%s'\nOPENSEARCH_API_KEY_EXPIRES='%s'\n" "$token" "$id" "$((now + life))" >> .env.new
  mv .env.new .env
  echo "API key $id written to .env; it expires in 30 days"
fi

# Revokes every other key of the API that is not revoked yet, so one an earlier run left behind goes too
list=$(curl -sSfk -u "$auth" "$api") || { echo "OpenSearch did not list its API keys" >&2; exit 1; }
for old in $(printf '%s' "$list" | sed 's/{"id":"/\
&/g' | grep '"name":"scriniarius-backend-' | grep -v '"revoked_at"' | sed 's/^{"id":"\([^"]*\)".*/\1/'); do
  [ "$old" = "$id" ] && continue
  curl -sSfk -u "$auth" -X DELETE "$api/$old" >/dev/null || { echo "OpenSearch did not revoke the earlier key $old: run this script again" >&2; exit 1; }
  echo "earlier API key $old revoked"
done
