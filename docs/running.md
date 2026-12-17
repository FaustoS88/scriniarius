# Running scriniarius

You need Docker and curl. Every command starts from the repo root.

```bash
git clone https://github.com/FaustoS88/scriniarius.git
cd scriniarius
./scripts/start.sh    # OpenSearch on https://localhost:9200, the API on port 3000 and the page on http://localhost:5173
```

The first run copies `.env.example` to `.env` and fills in two random passwords without printing them: the admin password of OpenSearch and `SCRINIARIUS_PASSWORD`, the one the page asks for. To choose either one, copy `.env.example` to `.env` yourself and set it there, in single quotes, before the first run; the script fills in only an empty password. Then it builds the images, starts OpenSearch, runs `scripts/setup-opensearch.sh` for the ingest pipeline, the index template and the API's key, starts the API and the page, and waits for both.

Running it again starts the stack if it is stopped and keeps the API's key while OpenSearch accepts it and it has more than a week left, otherwise gives the API a new one; `docker compose up -d` starts it and keeps the current key.

The API checks OpenSearch and its key when it starts and stops there if either fails; `docker compose logs api` shows `OpenSearch OK 3.10.1` when both are fine. The smoke test uploads a sample PDF, a scan and a photo through the API, finds each by a word on it, and deletes what it wrote:

```bash
./scripts/smoke-test.sh
```

OpenSearch keeps its data in a Docker volume, `opensearch-data`, which `docker volume ls` lists with the compose project's name in front: `scriniarius_opensearch-data` in a clone named scriniarius. The index, the ingest pipeline, the admin user and the API's key all live there, so the documents survive `docker compose down` and `up`, and a rebuild of the OpenSearch image. The API keeps the uploaded files in a second volume, `files-data`. `docker compose down -v` deletes both volumes, every document and every file; the next `up` starts from an empty cluster, and `./scripts/start.sh` sets it up again (its note that the previous key was not revoked is expected then).

A stack that ran with an earlier `docker-compose.yml`, one without this volume, kept its data inside the OpenSearch container. The first `docker compose up` with this file replaces that container and starts from an empty cluster, as after `docker compose down -v`: run `./scripts/start.sh` and upload the documents again.

The admin password is set only on the first start with an empty volume. From then on it stays the one `.env` held at that moment: editing `.env` does not change it, and with a different password there the health check and the setup script cannot log in.

The key lasts 30 days. A run of `./scripts/start.sh` replaces it in its last week, after it expires, or when OpenSearch refuses it; other runs keep it.

Tesseract reads scans and photos in English. To read other languages, set `OCR_LANGUAGES` in `.env` to Tesseract's codes joined by `+`, such as `eng+ita+spa`, and run `./scripts/start.sh`: it rebuilds the API's image with those languages. Every extra language makes each page slower to read.

To change the sign-in password, edit `SCRINIARIUS_PASSWORD` in `.env` and run `docker compose up -d`: the API restarts with it, and every session ends.

The page calls the API at `http://localhost:3000`. The address is fixed in its JavaScript when the page is built, so to call the API somewhere else, set `VITE_API_URL=https://api.example.com` in `.env`, where compose reads it for every later build too, and rebuild the page with `docker compose up -d --build page`. A page served at another address than `http://localhost:5173` also needs that address in `PAGE_URL`, and `docker compose up -d` to restart the API. The session cookie is `SameSite=Strict`, so the page and the API need to share a site, such as one domain on two ports.
