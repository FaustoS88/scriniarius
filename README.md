<h1 align="center">scriniarius</h1>

<p align="center">
  <em>Upload PDFs and search their text.</em>
</p>

<p align="center">
  <a href="https://github.com/FaustoS88/scriniarius/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://img.shields.io/github/actions/workflow/status/FaustoS88/scriniarius/ci.yml?branch=main&style=flat-square&label=CI" alt="CI"></a>
  <a href="https://github.com/FaustoS88/scriniarius/actions/workflows/github-code-scanning/codeql?query=branch%3Amain"><img src="https://img.shields.io/github/actions/workflow/status/FaustoS88/scriniarius/github-code-scanning%2Fcodeql?branch=main&style=flat-square&label=CodeQL" alt="CodeQL"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/FaustoS88/scriniarius?style=flat-square" alt="AGPL-3.0 license"></a>
</p>

<p align="center">
  <a href="#how-it-works">How it works</a> · <a href="#run-it-locally">Run it locally</a> · <a href="#security-choices">Security choices</a> · <a href="#tests">Tests</a> · <a href="#license">License</a>
</p>

A NestJS API, run by bun, sends each file through an OpenSearch ingest pipeline that extracts the text, and a React page searches it as you type.

![The search page as a word is typed: "archive" finds two PDFs and "invoice" finds one, with the word highlighted in their text](docs/search.gif)

## How it works

scriniarius has one account, whose password is `SCRINIARIUS_PASSWORD` in `.env`. The page asks for it, and `POST /auth/login` answers with a session cookie that lasts seven days; `POST /auth/logout` clears it. Every route that reads or changes documents answers 401 without a valid session, while the API reference at `/docs` stays open.

The page posts each PDF to `POST /search/index` as multipart, with the file name as its title. The API checks the fields that come with the file, rejecting any it does not know, turns the file into base64 and indexes the document into the `documents` index through the `attachments` ingest pipeline. The pipeline extracts the text into `attachment.content` and drops the base64, so search hits stay light. A document without a file, with just a title, body and tags, can also come as JSON and is indexed as it is. A document sent without an id gets a UUID, which the answer carries.

The API also keeps each uploaded file, in a volume of its own, and records its name, size and SHA-256 with the document. `GET /documents/:id/file` serves it under its original name: a PDF opens in the browser, any other file downloads. On the page, the title of a result with a file links to it. Indexing an id again with another file replaces its file, and without a file removes it.

As you type, the page waits for a 300 ms pause, then calls `GET /search?q=...`. The API runs a `simple_query_string` over every field and finds the documents that have all the words of the query. The page shows each hit with a short excerpt of its text. When the text has the matched words, the excerpt is taken around them and marks them; otherwise it is the start of the text. Before the first upload the answer is an empty list.

From a terminal, signing in with the password, typed without showing it, then the same upload with two tags, one part for each, and a search:

```bash
IFS= read -rs pw && curl -c cookies.txt --data-urlencode "password=$pw" http://localhost:3000/auth/login
curl -b cookies.txt -F file=@report.pdf -F title=report.pdf -F tags=sea -F tags=harbour http://localhost:3000/search/index
curl -b cookies.txt 'http://localhost:3000/search?q=harbour'
```

`DELETE /documents/:id` deletes one document and its file, and `DELETE /search/index` drops the index and every file. `http://localhost:3000/docs` describes the two sign-in routes and the five document routes in OpenAPI, with their parameters, the JSON and multipart bodies and the error answers, and lets you try each one once you have signed in there with `POST /auth/login`; `/docs-json` serves the same document.

## Limits

The API takes files up to 50 MiB and answers 413 to anything larger. The base64 of a file goes to OpenSearch in one JSON string, and OpenSearch accepts at most 50 million characters in one string by default, about 36 MiB of file, so the compose file raises that to 70 million.

The pipeline extracts up to 100,000 characters of text from each file. A document sent as JSON can be up to 100 KB.

A search returns up to 100 hits at a time, paged with `from` and `size`. Paging that is not a number gets a 400. So does paging past the first 10,000 hits, or any other request OpenSearch answers with a 400, and the answer carries OpenSearch's reason.

When OpenSearch is too busy to take a document, for instance with two large uploads at once, it answers 429; the API passes that on, so the caller can try again.

## Security choices

- Every route that reads or changes documents needs a session. The session cookie is `HttpOnly` and `SameSite=Strict`, and holds its expiry signed with a random key the API makes each time it starts, so a restart of the API ends every session. Five wrong passwords from one IP address within a minute lock the login from that IP address for the next minute.
- The API allows credentials only from the page's address, `PAGE_URL` in `.env` (`http://localhost:5173` by default), and answers 403 to a request whose `Origin` is neither that address nor its own. curl and a click on a file link send no `Origin` and go on to the session check.
- The API sends `Authorization: ApiKey ...` with a key that can read, write and manage only the `documents` index; on the cluster it gets just `cluster:monitor/main`, for the startup check, and `indices:data/write/bulk`. The key lasts 30 days.
- `scripts/setup-opensearch.sh` creates the key as admin, writes it to `.env` without printing it, and revokes the previous key only after the new one is saved.
- OpenSearch errors carry the request with its `Authorization` header, so the API logs only their name, status and message.
- Secrets live in `.env`, which git ignores and `.dockerignore` keeps out of image builds; compose passes each container only what it needs, the admin password to OpenSearch and the key to the API. `.env.example` has empty values, and `scripts/start.sh` writes random passwords to `.env` without printing them.
- OpenSearch is pinned to 3.10.1 (API keys need 3.7 or later), and the image turns API keys on before the security index is first created: the build fails if that edit does not land.
- Only a PDF, recognized by its first bytes, is served inline; any other file is served as an attachment, and every file with `X-Content-Type-Options: nosniff`, so an uploaded HTML page never runs from the API's address. Each file is named after the SHA-256 of its document's id and of its content, so no id reaches outside the files directory.
- This setup is for local development: OpenSearch serves the demo certificate it ships with, signed by its own demo CA, and the API's client accepts it without checking it.

## Run it locally

You need Docker and curl. Every command starts from the repo root.

```bash
git clone https://github.com/FaustoS88/scriniarius.git
cd scriniarius
./scripts/start.sh    # OpenSearch on https://localhost:9200, the API on port 3000 and the page on http://localhost:5173
```

The first run copies `.env.example` to `.env` and fills in two random passwords without printing them: the admin password of OpenSearch and `SCRINIARIUS_PASSWORD`, the one the page asks for. To choose either one, copy `.env.example` to `.env` yourself and set it there, in single quotes, before the first run; the script fills in only an empty password. Then it builds the images, starts OpenSearch, runs `scripts/setup-opensearch.sh` for the ingest pipeline, the index template and the API's key, starts the API and the page, and waits for both.

Running it again starts the stack if it is stopped and gives the API a new key; `docker compose up -d` starts it and keeps the current key.

The API checks OpenSearch and its key when it starts and stops there if either fails; `docker compose logs api` shows `OpenSearch OK 3.10.1` when both are fine. The smoke test uploads a sample PDF through the API, finds it by a word of its text, and deletes what it wrote:

```bash
./scripts/smoke-test.sh
```

OpenSearch keeps its data in a Docker volume, `opensearch-data`, which `docker volume ls` lists with the compose project's name in front: `scriniarius_opensearch-data` in a clone named scriniarius. The index, the ingest pipeline, the admin user and the API's key all live there, so the documents survive `docker compose down` and `up`, and a rebuild of the OpenSearch image. The API keeps the uploaded files in a second volume, `files-data`. `docker compose down -v` deletes both volumes, every document and every file; the next `up` starts from an empty cluster, and `./scripts/start.sh` sets it up again (its note that the previous key was not revoked is expected then).

A stack that ran with an earlier `docker-compose.yml`, one without this volume, kept its data inside the OpenSearch container. The first `docker compose up` with this file replaces that container and starts from an empty cluster, as after `docker compose down -v`: run `./scripts/start.sh` and upload the documents again.

The admin password is set only on the first start with an empty volume. From then on it stays the one `.env` held at that moment: editing `.env` does not change it, and with a different password there the health check and the setup script cannot log in.

The key lasts 30 days. Run `./scripts/start.sh` again before then to replace it.

To change the sign-in password, edit `SCRINIARIUS_PASSWORD` in `.env` and run `docker compose up -d`: the API restarts with it, and every session ends.

The page calls the API at `http://localhost:3000`. The address is fixed in its JavaScript when the page is built, so to call the API somewhere else, set `VITE_API_URL=https://api.example.com` in `.env`, where compose reads it for every later build too, and rebuild the page with `docker compose up -d --build page`. A page served at another address than `http://localhost:5173` also needs that address in `PAGE_URL`, and `docker compose up -d` to restart the API. The session cookie is `SameSite=Strict`, so the page and the API need to share a site, such as one domain on two ports.

## Develop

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

## Tests

`cd backend && bun test` runs without OpenSearch. The unit tests of `SearchService` use a fake OpenSearch client and a real files directory in a temporary folder, and the HTTP tests build the API from its real module with the service faked, to check the routes, paging, validation, the answers to OpenSearch errors, how files are served and the OpenAPI document. The tests of `AuthService` and of sign-in check the session's expiry and signature, the lock after wrong passwords, the 401 on every document route and the 403 to other addresses.

`cd frontend && bun test` renders the page in happy-dom with `fetch` faked. It checks the results, with the matched words marked and any other HTML shown as text, the link to a result's file, the empty and error states, `?q=` in the address, the upload, and signing in and out, with every request sent with credentials.

The smoke test above covers the rest against a real OpenSearch. It and the other test scripts sign in first with the password in `.env`; the smoke test also checks the 401 without the cookie, the 403 to another address and the CORS headers the page's address gets back. `./scripts/large-upload-test.sh` uses bun to write a PDF of exactly 50 MiB, the largest the API takes, then uploads it and finds it by its text. Its base64 fits in one JSON string only because the compose file raises OpenSearch's limit, so the test fails if that line goes. `./scripts/file-test.sh` uploads the sample PDF under an id holding `/`, downloads it, replaces it with another file and then with none, and deletes the document, counting the files in the API's container at each step. `./scripts/restart-test.sh` uploads the sample PDF, restarts the whole stack with `docker compose down` and `up`, checks that the session from before answers 401, signs in again, and finds the PDF again with the same key and downloads the same bytes. Then it runs the setup script, checks that the script revoked the key from before the restart and that only the new key works, and restarts the API with it.

GitHub Actions runs them on pull requests to `develop` and `main` and on every push to those branches (`.github/workflows/ci.yml`). One job lints, builds and tests the API, and another the page. The smoke job runs `./scripts/start.sh` on the fresh checkout and checks that the passwords it wrote are not in its output, then sets a sign-in password with characters a form or a URL would change and runs the script again, which has to keep both passwords and replace the key. Then it runs the smoke test and the large upload, checks that the page is served, runs the file test and the restart test, and last drops the index and checks that no file is left. These three jobs install the bun that the Dockerfiles pin, and stop if the Dockerfiles pin different versions.

On a pull request, the first job reads the changed files and turns on only the jobs they can affect: a change under `backend/` or `frontend/` runs that side and the smoke job, a change only to Markdown or `docs/` runs none of the three, and any other change, a Dockerfile included, runs all of them. Another job fails a pull request that adds a dependency with a known vulnerability. The last job, `CI`, fails when any job failed or was cancelled, and counts a skipped job as passed.

Every two months Dependabot opens pull requests to `develop` for new versions of bun in the images, of the packages and of the Actions (`.github/dependabot.yml`).

## Layout

- `backend/`: the NestJS API (sign-in and the guard every route goes through, the search controller over a `SearchService`, the documents controller that serves and deletes one document, the files service, the OpenSearch client and its error filter, request validation).
- `frontend/`: the React page (PDF upload, search as you type).
- `scripts/`: the setup script, the sign-in the test scripts share, the smoke test with its sample PDF, the large upload test with the script that writes its PDF, the file test, the restart test, and the script that prints the bun version the Dockerfiles pin.
- `Dockerfile`: OpenSearch 3.10.1 with the ingest-attachment plugin and API keys on.
- `backend/Dockerfile`, `frontend/Dockerfile`: the API on bun, and the page built by Vite on bun and served by nginx. Both build from the repo root.
- `docker-compose.yml`: a single OpenSearch node with its data volume, the API with its files volume, and the page.
- `.github/workflows/ci.yml`: the CI jobs and the `CI` check that sums them up.

## The name

A scriniarius was a clerk of the scrinia: the boxes, and later the offices, in which the Romans kept scrolls and documents.

## License

AGPL-3.0-only, see [LICENSE](LICENSE).

Copyright (c) 2025 FaustoS88
