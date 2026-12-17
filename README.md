<h1 align="center">scriniarius</h1>

<p align="center">
  <em>Upload your PDFs, then find any of them by a word inside, as you type.<br>Your documents stay on your machine.</em>
</p>

<p align="center">
  <a href="https://github.com/FaustoS88/scriniarius/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://img.shields.io/github/actions/workflow/status/FaustoS88/scriniarius/ci.yml?branch=main&style=flat-square&label=CI" alt="CI"></a>
  <a href="https://github.com/FaustoS88/scriniarius/actions/workflows/github-code-scanning/codeql?query=branch%3Amain"><img src="https://img.shields.io/github/actions/workflow/status/FaustoS88/scriniarius/github-code-scanning%2Fcodeql?branch=main&style=flat-square&label=CodeQL" alt="CodeQL"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/FaustoS88/scriniarius?style=flat-square" alt="AGPL-3.0 license"></a>
</p>

<p align="center">
  <a href="#get-started">Get started</a> · <a href="#what-you-get">What you get</a> · <a href="#under-the-hood">Under the hood</a> · <a href="#documentation">Documentation</a>
</p>

---

![The search page as a word is typed: "archive" finds two PDFs and "invoice" finds one, with the word highlighted in their text](docs/search.gif)

## Get started

You need Git, Docker and curl.

```bash
git clone https://github.com/FaustoS88/scriniarius.git && cd scriniarius
./scripts/start.sh
```

Then open http://localhost:5173 and sign in with `SCRINIARIUS_PASSWORD`, which the script wrote to `.env` without printing it. [Running scriniarius](docs/running.md) covers choosing your own passwords, where your documents live and serving the page from another address.

## What you get

| You want | scriniarius gives you |
|---|---|
| To find a PDF by a word in it | Search as you type over the text of every file, with an excerpt around the match and the words marked |
| To read the original | A result from an uploaded PDF opens the original |
| To keep it private | One password in front of every document, on your own machine |
| To start without reading a manual | One command that writes the passwords, builds the images and starts the stack |
| An archive that lasts | Documents and files that survive restarts and rebuilds, in Docker volumes |
| To script it | A REST API with its OpenAPI reference at `/docs`, scriptable with curl |

## Is scriniarius for you?

It is if you want a small, private place for your PDFs, started with one command on your own machine, where any word finds the file.

It is not, yet, if your PDFs are scans or photos: scriniarius reads the text inside a PDF and does not run OCR. If you need OCR today, several users or documents pulled in from your mail, [paperless-ngx](https://github.com/paperless-ngx/paperless-ngx) does all of that.

## Under the hood

A NestJS API, run by bun, sends each file through an OpenSearch ingest pipeline that extracts the text, and a React page searches it as you type.

```mermaid
flowchart LR
  page["React page"] -->|"upload, search"| api["NestJS API on bun"]
  api -->|"index through the ingest pipeline"| os[("OpenSearch")]
  api -->|"keep the original"| files[("files volume")]
```

- **The pipeline does the reading.** OpenSearch's attachment processor extracts the text with Apache Tika, then the pipeline drops the file's base64, so the index holds text and search hits stay light.
- **The API never holds admin rights.** It talks to OpenSearch with an API key that can read, write and manage the `documents` index and make only the two cluster calls it needs. The setup script creates it, writes it to `.env` without printing it, and revokes the previous one; `./scripts/start.sh` replaces it each time it runs.
- **Sign-in is simple and strict.** One password, an `HttpOnly`, `SameSite=Strict` cookie signed with a key the API makes when it starts, and a one-minute lock on an address after five wrong passwords from it.
- **An uploaded file cannot turn into a web page.** Only a PDF opens in the browser, anything else downloads, and every file goes out with `nosniff`. Each is stored under a hash, so no id reaches outside the files directory.
- **A string stays a string.** An index template turns off date detection, so a file named like a date does not break the next upload.
- **CI starts the real stack.** Next to unit tests with a fake OpenSearch, the smoke job starts the stack with the command above, uploads, searches, restarts it and checks the files, and one required check sums up every job.

## Documentation

- [Using scriniarius](docs/usage.md): signing in, uploading, searching, the API routes with curl, and the limits.
- [Running scriniarius](docs/running.md): the first run, the passwords, the volumes, the API key and serving from another address.
- [Security choices](docs/security.md): sessions, the API key, how files are served and what is for local use only.
- [Developing scriniarius](docs/development.md): reload on save, the tests, CI and the layout of the repo.

## The name

A scriniarius was a clerk of the scrinia: the boxes, and later the offices, in which the Romans kept scrolls and documents.

## License

AGPL-3.0-only, see [LICENSE](LICENSE).

Copyright (c) 2025 FaustoS88
