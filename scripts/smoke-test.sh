#!/bin/sh
# Uploads scripts/fixtures/sample.pdf through the backend, as the page does, then finds it by a word of its text;
# finds a scanned PDF and a photo by a word that Tesseract reads on them, and checks that a text file gets 415.
set -eu
cd "$(dirname "$0")"
api=${API_URL:-http://localhost:3000}
. ./sign-in.sh
id="smoke-$(date +%s)-$$"
text_id= twin_id= long_url= scan_id="scan-$(date +%s)-$$" photo_id="photo-$(date +%s)-$$" bill_id="bill-$(date +%s)-$$"

# Deletes this run's documents at exit, so repeated runs do not pile up matches
cleanup() {
  for d in "$id" "$text_id" "$twin_id" "$long_url" "$scan_id" "$photo_id" "$bill_id"; do
    [ -n "$d" ] || continue
    curl -s -o /dev/null -X DELETE "$api/documents/$d"
  done
}
trap cleanup EXIT

curl -sSf "$api/search/index" -F "id=$id" -F title=sample.pdf -F file=@fixtures/sample.pdf >/dev/null
# A synthetic bill with a text layer: the review must use the values both readers confirmed and point back to its page
curl -sSf -o /dev/null "$api/search/index" -F "id=$bill_id" -F title=bill.pdf -F file=@fixtures/bill.pdf
review=$(curl -sSf "$api/bill-review")
case $review in *"\"id\":\"due-$bill_id\""*) ;; *) echo "smoke test failed: the bill review did not find the bill's confirmed due date" >&2; exit 1 ;; esac
case $review in *"\"documentId\":\"$bill_id\""*) ;; *) echo "smoke test failed: the bill review does not point at the uploaded bill" >&2; exit 1 ;; esac
# Two notes sent without an id: the API makes one for each and answers with it
note() {
  curl -sSf -X POST "$api/search/index" -H 'Content-Type: application/json' \
    -d '{"title":"plain note","body":"an aardvark without a file"}' | sed -n 's/.*"indexed":"\([^"]*\)".*/\1/p'
}
text_id=$(note)
twin_id=$(note)
[ -n "$text_id" ] && [ -n "$twin_id" ] && [ "$twin_id" != "$text_id" ] || { echo "smoke test failed: two documents sent without an id did not get two ids" >&2; exit 1; }
# An id of 128 emoji, exactly 512 bytes in UTF-8: the longest the API and OpenSearch both take
long_id=$(printf '\360\237\230\200%.0s' $(seq 128))
long_url=$(printf '%%F0%%9F%%98%%80%.0s' $(seq 128))
curl -sSf -o /dev/null -X POST "$api/search/index" -H 'Content-Type: application/json' \
  -d "{\"id\":\"$long_id\",\"title\":\"long id\"}" || { echo "smoke test failed: an id of exactly 512 bytes was refused" >&2; exit 1; }
hits=$(curl -sSf "$api/search?q=aardvark")

case $hits in *"\"_id\":\"$id\""*) ;; *) echo "smoke test failed: the PDF $id was not found by its text" >&2; exit 1 ;; esac
case $hits in *"\"_id\":\"$text_id\""*) ;; *) echo "smoke test failed: the document without a file was not found" >&2; exit 1 ;; esac
case $hits in *"\"_id\":\"$twin_id\""*) ;; *) echo "smoke test failed: the second document without an id was not found" >&2; exit 1 ;; esac
case $hits in *'"data":'*) echo "smoke test failed: search hits still carry the base64 file" >&2; exit 1 ;; esac
# Without the cookie the API answers 401; a page at another address gets 403 even with it; the page's address gets credentials back
s=$(command curl -s -o /dev/null -w '%{http_code}' "$api/search?q=aardvark"); [ "$s" = 401 ] || { echo "smoke test failed: a search without the session cookie answered $s, not 401" >&2; exit 1; }
s=$(curl -s -o /dev/null -w '%{http_code}' -H 'Origin: http://evil.example' "$api/search?q=aardvark"); [ "$s" = 403 ] || { echo "smoke test failed: a search from another address answered $s, not 403" >&2; exit 1; }
# The page's address as compose passes it to the API (an exported PAGE_URL wins over .env), in lower case like the headers
page=${PAGE_URL:-$(. ../.env; printf %s "${PAGE_URL:-}")}
page=$(printf %s "${page:-http://localhost:5173}" | tr 'A-Z' 'a-z'); page=${page%/}
# Without the default port, as the API reads the address
case $page in http://*:80) page=${page%:80} ;; https://*:443) page=${page%:443} ;; esac
headers=$(curl -sSf -o /dev/null -D - -H "Origin: $page" "$api/search?q=aardvark" | tr -d '\r' | tr 'A-Z' 'a-z')
case $headers in *"access-control-allow-origin: $page"*) ;; *) echo "smoke test failed: the answer to the page's address did not allow it as origin" >&2; exit 1 ;; esac
case $headers in *"access-control-allow-credentials: true"*) ;; *) echo "smoke test failed: the answer to the page's address did not allow credentials" >&2; exit 1 ;; esac
# Tesseract reads the scan, a PDF holding only an image, and the photo
curl -sSf -o /dev/null "$api/search/index" -F "id=$scan_id" -F title=scan.pdf -F file=@fixtures/scan.pdf
curl -sSf -o /dev/null "$api/search/index" -F "id=$photo_id" -F title=photo.jpg -F file=@fixtures/photo.jpg
case $(curl -sSf "$api/search?q=quokka") in *"\"_id\":\"$scan_id\""*) ;; *) echo "smoke test failed: the scanned PDF was not found by a word on it" >&2; exit 1 ;; esac
case $(curl -sSf "$api/search?q=pangolin") in *"\"_id\":\"$photo_id\""*) ;; *) echo "smoke test failed: the photo was not found by a word on it" >&2; exit 1 ;; esac
# The viewer copies carry the text Tesseract read; a PDF with text on every page has no copy, and its file is the upload
viewtext() {
  curl -sSf "$api/documents/$1/view" | docker compose exec -T api pdftotext -q - -
}
case $(viewtext "$scan_id" | tr 'A-Z' 'a-z') in *quokka*) ;; *) echo "smoke test failed: the copy for the viewer of the scan does not hold its text" >&2; exit 1 ;; esac
case $(viewtext "$photo_id" | tr 'A-Z' 'a-z') in *pangolin*) ;; *) echo "smoke test failed: the copy for the viewer of the photo does not hold its text" >&2; exit 1 ;; esac
s=$(curl -s -o /dev/null -w '%{http_code}' "$api/documents/$id/view")
[ "$s" = 404 ] || { echo "smoke test failed: a PDF with text on every page answered $s for its viewer copy, not 404" >&2; exit 1; }
curl -sSf "$api/documents/$id/file" | cmp -s - fixtures/sample.pdf || { echo "smoke test failed: the file of the PDF with text on every page is not the upload" >&2; exit 1; }
s=$(printf 'an aardvark\n' | curl -s -o /dev/null -w '%{http_code}' "$api/search/index" -F 'file=@-;filename=note.pdf')
[ "$s" = 415 ] || { echo "smoke test failed: a text file named .pdf answered $s, not 415" >&2; exit 1; }
echo "smoke test passed: $id found by the text of its PDF; a scan and a photo by the words on them; all after signing in"
