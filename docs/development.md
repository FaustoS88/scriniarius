# Developing scriniarius

To work on the code with reload on save, run only OpenSearch in Docker (`docker compose stop api page` after `./scripts/start.sh`), and start the API and the page with [bun](https://bun.com/docs/installation) at the version CI and the images use, which `./scripts/bun-version.sh` prints, each in its own terminal:

```bash
cd backend && bun install
(set -a; . ../.env; set +a; bun run start:dev)    # the API on port 3000, with .env loaded only for it
```

```bash
cd frontend && bun install
bun run start:dev    # the page, served by Vite on http://localhost:5173
```

Vite reads `VITE_API_URL` there too: `VITE_API_URL=http://localhost:3001 bun run start:dev` points the page at an API on port 3001.

`bun install` in `frontend/` runs its `postinstall`, which copies PDF.js's `wasm`, `standard_fonts` and `cmaps` into `frontend/public/pdfjs`; git ignores that folder, and Vite and the built page serve it.

An API started with `bun run start:dev` reads scans and photos, and makes their copies for the viewer, with `pdftotext`, `pdftoppm`, `qpdf` 11.9 or later and Tesseract installed on your machine: `brew install poppler qpdf tesseract tesseract-lang` on macOS, `apt-get install poppler-utils qpdf tesseract-ocr` and a `tesseract-ocr-<code>` package for each language on Debian or Ubuntu. Without poppler or Tesseract it indexes every file through the pipeline and logs why; without qpdf it indexes the text Tesseract read but makes no copy for the viewer, and logs why.

## Tests

`cd backend && bun test` runs without OpenSearch. The unit tests of `SearchService` use a fake OpenSearch client and a real files directory in a temporary folder, and the HTTP tests build the API from its real module with the service faked, to check the routes, paging, validation, the answers to OpenSearch errors, how files are served and the OpenAPI document. `bun run bench:bills` in `backend/` prints the confirmation bench of the bill reader: one correct pair of texts, then each field changed in one reader. The tests of `AuthService` and of sign-in check the session's expiry and signature, the lock after wrong passwords, the 401 on every document route and the 403 to other addresses.

`cd frontend && bun test` renders the page in happy-dom with `fetch` faked. It checks the results, with the matched words marked and any other HTML shown as text, the link to a result's file, the empty and error states, `?q=` in the address, the upload, and signing in and out, with every request sent with credentials. With the viewer faked, it also checks that a click opens it with the words of the search, a quoted phrase whole and an excluded word left out.

The smoke test, `./scripts/smoke-test.sh`, covers the rest against a real OpenSearch, and finds a scanned PDF and a photo by words that Tesseract reads on them. It also reads the copies at `/documents/:id/view` with `pdftotext` inside the API's container, and checks that a PDF with text on every page has no copy. It and the other test scripts sign in first with the password in `.env`; the smoke test also checks the 401 without the cookie, the 403 to another address, the 415 to a text file named `note.pdf` and the CORS headers the page's address gets back. `./scripts/large-upload-test.sh` uses bun to write a PDF of exactly 50 MiB, the largest the API takes, then uploads it and finds it by its text. Its base64 fits in one JSON string only because the compose file raises OpenSearch's limit, so the test fails if that line goes. `./scripts/file-test.sh` uploads the sample PDF under an id holding `/`, downloads it, replaces it with a photo and then with no file, and deletes the document, counting the files in the API's container at each step. `./scripts/restart-test.sh` uploads the sample PDF, restarts the whole stack with `docker compose down` and `up`, checks that the session from before answers 401, signs in again, and finds the PDF again with the same key and downloads the same bytes. Then it runs the setup script, checks that the script revoked the key from before the restart and that only the new key works, and restarts the API with it.

GitHub Actions runs them on pull requests to `develop` and `main` and on every push to those branches (`.github/workflows/ci.yml`). One job lints, builds and tests the API, and another the page. The smoke job runs `./scripts/start.sh` on the fresh checkout and checks that the passwords it wrote are not in its output, then sets a sign-in password with characters a form or a URL would change and runs the script again, which has to keep both passwords and replace the key. Then it runs the smoke test and the large upload, checks that the page is served, runs the file test and the restart test, and last drops the index and checks that no file is left. These three jobs install the bun that the Dockerfiles pin, and stop if the Dockerfiles pin different versions.

On a pull request, the first job reads the changed files and turns on only the jobs they can affect: a change under `backend/` or `frontend/` runs that side and the smoke job, a change only to Markdown or `docs/` runs none of the three, and any other change, a Dockerfile included, runs all of them. Another job fails a pull request that adds a dependency with a known vulnerability. The last job, `CI`, fails when any job failed or was cancelled, and counts a skipped job as passed.

Every two months Dependabot opens pull requests to `develop` for new versions of bun in the images, of the packages and of the Actions (`.github/dependabot.yml`).

## Layout

- `backend/`: the NestJS API (sign-in and the guard every route goes through, the search controller over a `SearchService`, the documents controller that serves and deletes one document, the files service, the OCR service that runs `pdftotext`, `pdftoppm`, Tesseract and `qpdf`, the OpenSearch client and its error filter, request validation).
- `frontend/`: the React page (upload, search as you type, the PDF.js viewer).
- `scripts/`: the setup script, the sign-in the test scripts share, the smoke test with its sample PDF, scan and photo, the large upload test with the script that writes its PDF, the file test, the restart test, and the script that prints the bun version the Dockerfiles pin.
- `Dockerfile`: OpenSearch 3.10.1 with the ingest-attachment plugin and API keys on.
- `backend/Dockerfile`, `frontend/Dockerfile`: the API on bun, and the page built by Vite on bun and served by nginx. Both build from the repo root.
- `docker-compose.yml`: a single OpenSearch node with its data volume, the API with its files volume, and the page.
- `.github/workflows/ci.yml`: the CI jobs and the `CI` check that sums them up.
