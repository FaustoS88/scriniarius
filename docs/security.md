# Security choices

- Every route that reads or changes documents needs a session. The session cookie is `HttpOnly` and `SameSite=Strict`, and holds its expiry signed with a random key the API makes each time it starts, so a restart of the API ends every session. Five wrong passwords from one IP address within a minute lock the login from that IP address for the next minute.
- The API allows credentials only from the page's address, `PAGE_URL` in `.env` (`http://localhost:5173` by default), and answers 403 to a request whose `Origin` is neither that address nor its own. curl and a click on a file link send no `Origin` and go on to the session check.
- The API sends `Authorization: ApiKey ...` with a key that can read, write and manage only the `documents` index; on the cluster it gets just `cluster:monitor/main`, for the startup check, and `indices:data/write/bulk`. The key lasts 30 days.
- `scripts/setup-opensearch.sh` creates the key as admin, writes it to `.env` without printing it, and revokes the previous key only after the new one is saved.
- OpenSearch errors carry the request with its `Authorization` header, so the API logs only their name, status and message.
- Secrets live in `.env`, which git ignores and `.dockerignore` keeps out of image builds; compose passes each container only what it needs, the admin password to OpenSearch and the key to the API. `.env.example` has empty values, and `scripts/start.sh` writes random passwords to `.env` without printing them.
- OpenSearch is pinned to 3.10.1 (API keys need 3.7 or later), and the image turns API keys on before the security index is first created: the build fails if that edit does not land.
- Only a PDF, recognized by its first bytes, is served inline; any other file is served as an attachment, and every file with `X-Content-Type-Options: nosniff`, so an uploaded HTML page never runs from the API's address. Each file is named after the SHA-256 of its document's id and of its content, so no id reaches outside the files directory.
- This setup is for local development: OpenSearch serves the demo certificate it ships with, signed by its own demo CA, and the API's client accepts it without checking it.
