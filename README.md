<h1 align="center">scriniarius</h1>

<p align="center">
  <em>Upload your PDFs, scans and photos, then find any of them by a word inside, as you type.<br>Your documents stay on your machine.</em>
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
| To find a scan or a photo | OCR with Tesseract reads scanned pages and JPEG or PNG photos on your machine, so their words are found too |
| To open a result at its match | The document opens at the first page that has a word of the search, with every match highlighted and buttons for the next and previous; scans and photos too |
| To know which bill numbers you can trust | For a text PDF bill from NOBE or DIGI (two Spanish suppliers), the invoice number, dates, period, subtotal, VAT, total, consumption and energy prices are kept only when both text readers give the same value or the bill's sums close; the rest is marked to review. A confirmed value opens its page, highlighted. |
| To see what needs attention in your bills | After an upload, a short review lists what is due, what changed from the previous bill, and what does not add up. Each item links to the page and the printed value behind it. A reload keeps the review open, and a button opens it again. |
| To read the original | A link in the viewer opens the file you uploaded |
| To delete without waiting for OCR | Deleting a document or dropping the index does not wait for OCR on a different upload still being read |
| To keep it private | One password in front of every document, on your own machine |
| To start without reading a manual | One command that writes the passwords, builds the images and starts the stack |
| An archive that lasts | Documents and files that survive restarts and rebuilds, in Docker volumes |
| To script it | A REST API, with its OpenAPI reference at `/docs` |

## Under the hood

A NestJS API, run by bun, sends each file through an OpenSearch ingest pipeline that extracts the text, or through Tesseract where there is no text to extract, and a React page searches it as you type. A result opens the document in PDF.js at the first page with a word of the search.

```mermaid
flowchart LR
  page["React page"] -->|"upload, search"| api["NestJS API on bun"]
  api -->|"index through the ingest pipeline"| os[("OpenSearch")]
  api -->|"read scans and photos"| ocr["Tesseract OCR"]
  api -->|"keep the original"| files[("files volume")]
```

- **The pipeline does the reading.** For a PDF with text on every page, OpenSearch's attachment processor extracts the text with Apache Tika, then the pipeline drops the file's base64, so the index holds text and search hits stay light.
- **OCR reads what has no text.** The API reads each PDF page with `pdftotext`. Pages without text, and photos, go to Tesseract OCR in the API's container, and the API indexes the text of every page, or of the photo, where the pipeline would have put it.
- **OCR writes the text layer the viewer reads.** For a scanned PDF, Tesseract writes a text-only page for each page it reads, and qpdf lays it over that page of the original. A photo becomes a one-page PDF with its text over it. The API keeps the copy beside the file, serves it at `GET /documents/:id/view` and deletes it with the document. A PDF whose pages all have text opens as it was uploaded.
- **The viewer finds the page in the browser.** PDF.js and its styles load only when a document opens. It searches the words from the search box, opens the first page that holds one, and highlights every match; the buttons step through them and a count says which one is shown. A quoted phrase stays whole and a word after `-` is left out.
- **A bill's numbers come back with their proof.** For a PDF with a text layer, the API reads the invoice number, dates, period, subtotal, VAT rate, VAT, total, consumption, supplier and the last P1, P2 and P3 energy prices from the `pdftotext` pages. A value is confirmed only when Tika's text reads the same field with the same value or the bill's arithmetic closes; otherwise the result marks it to review. The reader stores the page and the text to highlight, and a click opens it in the viewer. A review on the page turns those fields into what is due, what changed and what does not add up, each with links back to its pages. Those links keep the file's version: after the document is replaced they ask for a fresh search instead of showing another file. The reader knows the Spanish labels of NOBE and DIGI bills. Scans and photos get no bill reading.
- **The API never holds admin rights.** It talks to OpenSearch with an API key that can read, write and manage the `documents` index and make only the two cluster calls it needs. The setup script creates it and writes it to `.env` without printing it, and `./scripts/start.sh` replaces it when run in its last week or later.
- **Sign-in is simple and strict.** One password, checked against its argon2id hash; an `HttpOnly`, `SameSite=Strict` cookie signed with a key the API makes when it starts; and an address that gets the password wrong five times in a minute is locked out for the next one.
- **An uploaded file cannot turn into a web page.** Only a PDF opens in the browser, anything else downloads, and every file goes out with `nosniff`. Each is stored under a hash, so no id reaches outside the files directory.
- **A string stays a string.** An index template turns off date detection, so a file named like a date does not break the next upload.
- **CI starts the real stack.** Next to unit tests with a fake OpenSearch, the smoke job starts the stack with the command above, finds a PDF, a scan and a photo by their words, restarts the stack and checks the files, and one required check sums up every job.


The bill confirmation bench runs without OpenSearch:

```bash
cd backend && bun run bench:bills
```

| Case | Fields | Confirmed | Flagged for review | Confirmed but wrong |
|---|---:|---:|---:|---:|
| both texts agree | 14 | 14 | 0 | 0 |
| one reader changes one value | 196 | 182 | 14 | 0 |
| the other reader changes one value | 196 | 187 | 9 | 0 |

In the last row the P1 and P2 energy prices have the same printed value, and
changing one in the second text flags that field too: a value under another
label does not confirm it.

## Documentation

- [Using scriniarius](docs/usage.md): signing in, uploading, searching, the API routes with curl, and the limits.
- [Running scriniarius](docs/running.md): the first run, the passwords, the volumes, the API key and serving from another address.
- [Security choices](docs/security.md): sessions, the API key, how files are served and what is for local use only.
- [Developing scriniarius](docs/development.md): reload on save, the tests, CI and the layout of the repo.

## The name

A scriniarius kept the scrinia: the boxes, and later the offices, in which the Romans kept scrolls and documents.

## License

AGPL-3.0-only, see [LICENSE](LICENSE).

Copyright (c) 2025 FaustoS88
