# Using scriniarius

scriniarius has one account, whose password is `SCRINIARIUS_PASSWORD` in `.env`. The page asks for it, and `POST /auth/login` answers with a session cookie that lasts seven days; `POST /auth/logout` clears it. Every route that reads or changes documents answers 401 without a valid session, while the API reference at `/docs` stays open.

The page posts each PDF or photo to `POST /search/index` as multipart, with the file name as its title. The API checks the fields that come with the file, rejecting any it does not know, turns a PDF with text on every page into base64 and indexes the document into the `documents` index through the `attachments` ingest pipeline. The pipeline extracts the text into `attachment.content` and drops the base64, so search hits stay light. The API takes PDF, JPEG and PNG files, told by their first bytes rather than their names, and answers any other file with 415. When a PDF has a page without text, as a scan does, the API renders that page and Tesseract reads it; a photo is read by Tesseract whole. The API indexes that text into `attachment.content`, every page in order, with the file's type, and the pipeline leaves it as it is, so a scan or a photo is found by its words like any PDF. If the reading fails, the document goes through the pipeline instead and the API logs why.

A document without a file, with just a title, body and tags, can also come as JSON and is indexed as it is. A document sent without an id gets a UUID, which the answer carries.

The API also keeps each uploaded file, in a volume of its own, and records its name, size and SHA-256 with the document. `GET /documents/:id/file` serves it under its original name: a PDF opens in the browser, any other file downloads. For a scan or a photo, the API also keeps a copy for the viewer: a PDF with the text Tesseract read laid over the pages it read, or a one-page PDF for a photo. Its hash is in the document as `view`, and `GET /documents/:id/view` serves it as a PDF. A PDF whose pages all have text has no copy, and the viewer reads the upload. Indexing an id again with another file replaces its file, and without a file removes it; the copy is replaced or removed with the document.

On the page, a plain click on the title of a result with a file opens the viewer: the document appears at the first page with a word of the search, and every match is highlighted. Previous and Next move through the matches, the count says which one is shown, and Esc or Close closes the viewer. The viewer searches the words from the search box: a quoted phrase stays whole, a word after `-` is left out, and the operators `+ | ( ) ~` and a trailing `*` are dropped. Without a `*` only whole words match; with one, a prefix finds longer words. Cmd, Ctrl, Shift or Alt click and the middle button still open the uploaded file in a new tab. A result without a file has no link. A scan or a photo uploaded before the viewer existed has no copy: the scan opens without searchable text, and the photo still downloads from its link.

For a PDF with a text layer that looks like a bill, the API also reads its invoice number, dates, consumption period, subtotal, VAT rate, VAT, total and consumption. It reads them from the `pdftotext` pages and checks the same printed values against the text Tika put in `attachment.content`. A field is confirmed when both texts show its printed value, or when the bill's arithmetic closes (`subtotal + VAT = total`, the VAT amount is within one cent of rate × subtotal, as printed bases are rounded, the detail lines sum to the subtotal, and the energy quantities sum to the stated consumption). The document's `bill` field keeps each value with its `raw` text, page and `confirmed` flag, and the checks it ran. The result shows these fields below its excerpt: a confirmed value opens the viewer at its page with the value highlighted, while an unconfirmed one says to review. Amounts are stored as integer cents; dates as ISO dates. The reader recognises the Spanish labels used by the bills it was tested on, such as `IMPORTE FACTURA`, `Base imponible` and `IVA`; a text PDF in which no total is found gets no `bill` field. Scans and photos have no second text reader here, so they get no `bill` field.

As you type, the page waits for a 300 ms pause, then calls `GET /search?q=...`. The API runs a `simple_query_string` over every field and finds the documents that have all the words of the query. The page shows each hit with a short excerpt of its text. When the text has the matched words, the excerpt is taken around them and marks them; otherwise it is the start of the text. Before the first upload the answer is an empty list.

From a terminal, signing in with the password, typed without showing it, then the same upload with two tags, one part for each, and a search:

```bash
IFS= read -rs pw && curl -c cookies.txt --data-urlencode "password=$pw" http://localhost:3000/auth/login
curl -b cookies.txt -F file=@report.pdf -F title=report.pdf -F tags=sea -F tags=harbour http://localhost:3000/search/index
curl -b cookies.txt 'http://localhost:3000/search?q=harbour'
```

`DELETE /documents/:id` deletes one document and its file, and `DELETE /search/index` drops the index and every file. `http://localhost:3000/docs` describes the two sign-in routes and the six document routes in OpenAPI, with their parameters, the JSON and multipart bodies and the error answers, and lets you try each one once you have signed in there with `POST /auth/login`; `/docs-json` serves the same document.

## Limits

The API takes files up to 50 MiB and answers 413 to anything larger. The base64 of a file goes to OpenSearch in one JSON string, and OpenSearch accepts at most 50 million characters in one string by default, about 36 MiB of file, so the compose file raises that to 70 million.

The pipeline extracts up to 100,000 characters of text from each file. A document sent as JSON can be up to 100 KB.

Tesseract takes a few seconds for each page. The API reads a scan or a photo from a temporary file, one at a time, before the queue that stores and indexes files: deleting another document, or dropping the index, does not wait for that reading. Uploads and deletes of the same id stay in the order they came, so a delete for an id whose upload is being read waits for the upload. An index drop does not wait for an upload still waiting for OCR or being read: that upload, and a write waiting behind it, can index after the drop. If `pdftotext`, `pdftoppm` or Tesseract runs for more than two minutes, it is stopped and the document goes through the pipeline. Text read by Tesseract is cut at 100,000 characters too. A PDF page that has any text of its own is not read by Tesseract.

A search returns up to 100 hits at a time, paged with `from` and `size`. Paging that is not a number gets a 400. So does paging past the first 10,000 hits, or any other request OpenSearch answers with a 400, and the answer carries OpenSearch's reason.

When OpenSearch is too busy to take a document, for instance with two large uploads at once, it answers 429; the API passes that on, so the caller can try again.
