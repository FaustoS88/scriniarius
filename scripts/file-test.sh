#!/bin/sh
# Uploads scripts/fixtures/sample.pdf under an id holding /, downloads it, replaces it with another file and then with no file, and deletes it.
# It counts the files in the api container, so it checks the local stack and not one at API_URL.
set -eu
cd "$(dirname "$0")"
api=http://localhost:3000
. ./sign-in.sh
id="file/$(date +%s)-$$"
# The id in a URL path
enc="file%2F${id#file/}"
tmp=$(mktemp -d)

cleanup() {
  rm -rf "$tmp"
  curl -s -o /dev/null -X DELETE "$api/documents/$enc" || :
}
trap cleanup EXIT

fail() { echo "file test failed: $1" >&2; exit 1; }
# How many files the API keeps
count() { (cd .. && docker compose exec -T api ls /app/files) | wc -l | tr -d ' '; }
# Downloads the document's file to $tmp/got, with the headers in $tmp/headers, and prints the status
download() { curl -s -o "$tmp/got" -D "$tmp/headers" -w '%{http_code}' "$api/documents/$enc/file"; }
viewstatus() { curl -s -o /dev/null -w '%{http_code}' "$api/documents/$enc/view"; }

before=$(count)
curl -sSf -o /dev/null "$api/search/index" -F "id=$id" -F "title=Sample report" -F file=@fixtures/sample.pdf
s=$(download); [ "$s" = 200 ] || fail "the PDF's file route answered $s, not 200"
cmp -s "$tmp/got" fixtures/sample.pdf || fail "the download is not the PDF that was uploaded"
grep -qi '^content-type: application/pdf' "$tmp/headers" || fail "the PDF was not served as application/pdf"
grep -qi '^content-disposition: inline; filename="sample.pdf"' "$tmp/headers" || fail "the PDF was not served inline under its name"
[ "$(count)" = $((before + 1)) ] || fail "the upload did not leave one file"
s=$(viewstatus); [ "$s" = 404 ] || fail "a PDF with text on every page answered $s for its viewer copy, not 404"

curl -sSf -o /dev/null "$api/search/index" -F "id=$id" -F "title=A photo" -F file=@fixtures/photo.jpg
s=$(download); [ "$s" = 200 ] || fail "the new version's file route answered $s, not 200"
cmp -s "$tmp/got" fixtures/photo.jpg || fail "the download is not the new version's file"
grep -qi '^content-disposition: attachment; filename="photo.jpg"' "$tmp/headers" || fail "a file that is not a PDF was not served as an attachment"
[ "$(count)" = $((before + 2)) ] || fail "a new version left the wrong number of files for its id"
s=$(viewstatus); [ "$s" = 200 ] || fail "the photo's copy for the viewer answered $s, not 200"

curl -sSf -o /dev/null -X POST "$api/search/index" -H 'Content-Type: application/json' \
  -d "{\"id\":\"$id\",\"title\":\"no file\",\"body\":\"an aardvark without a file\"}"
s=$(download); [ "$s" = 404 ] || fail "a version without a file answered $s for its file, not 404"
s=$(viewstatus); [ "$s" = 404 ] || fail "a version without a file answered $s for its viewer copy, not 404"
[ "$(count)" = "$before" ] || fail "a version without a file left the earlier file behind"

curl -sSf -o /dev/null "$api/search/index" -F "id=$id" -F title=sample.pdf -F file=@fixtures/sample.pdf
curl -sSf -o /dev/null -X DELETE "$api/documents/$enc"
hits=$(curl -sSf "$api/search?q=aardvark")
case $hits in *"\"_id\":\"$id\""*) fail "search still found the deleted document" ;; esac
s=$(download); [ "$s" = 404 ] || fail "the deleted document's file route answered $s, not 404"
[ "$(count)" = "$before" ] || fail "deleting the document left its file behind"
echo "file test passed: $id downloaded, replaced and deleted with its file"
