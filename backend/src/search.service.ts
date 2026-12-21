import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Client, errors } from '@opensearch-project/opensearch';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IndexDocumentDto } from './dto/index-document.dto';
import { FilesService } from './files.service';
import {
  fileType,
  OcrService,
  type FileType,
  type OcrRead,
} from './ocr.service';
import { readBill } from './bill';
import type { BillReviewDocument } from './bill-review';

const INDEX = 'documents';
// As much text as the attachments pipeline extracts from a file
const MAX_TEXT = 100_000;

// A file as multer gives it
export interface Upload {
  buffer: Buffer;
  originalname: string;
}

@Injectable()
export class SearchService {
  // File stores, index writes and deletes run one at a time; an upload reads its text before taking a turn
  private queue: Promise<unknown> = Promise.resolve();
  // OCR reads one upload at a time, without holding the queue that changes the index and files
  private ocrQueue: Promise<unknown> = Promise.resolve();
  // Uploads and deletes of the same id take turns, in the order they came
  private readonly idTurns = new Map<string, Promise<unknown>>();
  private readonly logger = new Logger(SearchService.name);

  constructor(
    private readonly client: Client,
    private readonly files: FilesService,
    private readonly ocr: OcrService,
  ) {}

  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => {});
    return result;
  }

  private inOcrTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.ocrQueue.then(task);
    this.ocrQueue = result.catch(() => {});
    return result;
  }

  private inIdTurn<T>(id: string, task: () => Promise<T>): Promise<T> {
    const result = (this.idTurns.get(id) ?? Promise.resolve()).then(task);
    const tail = result.catch(() => {});
    this.idTurns.set(id, tail);
    void tail.then(() => {
      if (this.idTurns.get(id) === tail) this.idTurns.delete(id);
    });
    return result;
  }

  // Every document's title and bill reading, without its text, for the bill review screen
  async billDocuments(): Promise<BillReviewDocument[]> {
    const response = await this.client.search({
      index: INDEX,
      ignore_unavailable: true,
      size: 10_000,
      body: {
        query: { match_all: {} },
        _source: ['title', 'bill', 'original.sha256'],
      },
    });
    return (
      response.body.hits.hits as {
        _id: string;
        _source?: {
          title?: string;
          bill?: BillReviewDocument['bill'];
          original?: { sha256?: string };
        };
      }[]
    ).map((hit) => ({
      id: hit._id,
      title: hit._source?.title,
      bill: hit._source?.bill,
      sha256: hit._source?.original?.sha256,
    }));
  }

  // All the words of q in any field, or every document when q is empty
  async search(q: string, from: number, size: number): Promise<any[]> {
    const query = q
      ? {
          simple_query_string: {
            query: q,
            fields: ['*'],
            default_operator: 'and' as const,
          },
        }
      : { match_all: {} };

    const response = await this.client.search({
      index: INDEX,
      // Before the first upload there is no index: that is no hits, not an error
      ignore_unavailable: true,
      from: Math.max(from, 0),
      size: Math.min(Math.max(size, 0), 100),
      body: {
        query,
        // One fragment per hit, with the matched words wrapped in <em>
        highlight: {
          fields: { 'attachment.content': {}, body: {} },
          fragment_size: 160,
          number_of_fragments: 1,
        },
      },
    });
    return response.body.hits.hits;
  }

  // The attachments pipeline extracts the text of the file, which it reads as base64 from `data`; refresh makes the document searchable at once.
  // Text that Tesseract reads goes in as `attachment` instead, which the pipeline leaves as it is.
  // Writes the new file, points the document at it, then deletes the id's older files
  index(doc: IndexDocumentDto, file?: Upload): Promise<{ indexed: string }> {
    const id = doc.id ?? randomUUID();
    return this.inIdTurn(id, async () => {
      const type = file && fileType(file.buffer);
      const upload =
        file && type
          ? await this.inOcrTurn(() => this.readUpload(id, file, type))
          : undefined;
      const read = upload?.read;
      const pages = upload?.pages;
      const result = await this.inTurn(async () => {
        let stored: { hash: string; written: boolean } | undefined;
        let view: { hash: string; written: boolean } | undefined;
        let body: object = doc;
        if (file) {
          stored = await this.files.store(id, file.buffer);
          try {
            if (read?.view) view = await this.files.store(id, read.view);
          } catch (error) {
            this.logger.warn(
              `Could not store the viewer copy of ${id}: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
          body = {
            ...doc,
            ...(read === undefined
              ? { data: file.buffer.toString('base64') }
              : {
                  attachment: {
                    content: read.text.slice(0, MAX_TEXT),
                    content_type: type,
                  },
                }),
            ...(view ? { view: { sha256: view.hash } } : {}),
            original: {
              name: file.originalname,
              size: file.buffer.length,
              sha256: stored.hash,
            },
          };
        }
        try {
          await this.client.index({
            index: INDEX,
            id,
            body,
            pipeline: 'attachments',
            refresh: 'true',
          });
        } catch (error) {
          // A file that was already there may be the one the current document points at
          if (stored?.written) await this.files.removeOne(id, stored.hash);
          if (view?.written) await this.files.removeOne(id, view.hash);
          throw error;
        }
        await this.files.remove(id, stored?.hash, view?.hash);
        return { indexed: id };
      });
      // Tika has now extracted the text; compare it with the pages pdftotext read before the write turn
      if (pages) await this.rememberBill(id, pages);
      return result;
    });
  }

  // The arithmetic can confirm a value on its own; the second reader, when it is there, confirms the rest.
  private async rememberBill(id: string, pages: string[]): Promise<void> {
    try {
      const bill = readBill(pages);
      if (!bill) return;
      const response = await this.client.get({
        index: INDEX,
        id,
      });
      const source = (
        response.body as
          | {
              _source?: Record<string, unknown> & {
                attachment?: { content?: unknown };
              };
            }
          | undefined
      )?._source;
      if (!source) return;
      const content = source.attachment?.content;
      const reading =
        typeof content === 'string' ? readBill(pages, content) : bill;
      if (!reading) return;
      // An update of these fields is refused by OpenSearch's field-level security:
      // replace the whole source instead, keeping the text and the other fields as they are.
      await this.client.index({
        index: INDEX,
        id,
        body: { ...source, bill: reading },
        refresh: 'true',
      });
    } catch (error) {
      this.logger.warn(
        `Could not confirm the bill fields of ${id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // OCR reads the upload from a temporary file, before the queue stores and indexes it; any failure leaves it to the pipeline
  private async readUpload(
    id: string,
    file: Upload,
    type: FileType,
  ): Promise<{ read?: OcrRead; pages?: string[] }> {
    let dir: string | undefined;
    try {
      dir = await mkdtemp(join(tmpdir(), 'scriniarius-ocr-'));
      const path = join(dir, 'upload');
      await writeFile(path, file.buffer);
      const read = await this.ocr.read(path, type);
      const pages =
        type === 'application/pdf' && read === undefined
          ? await this.ocr.pages(path)
          : undefined;
      return { read, pages };
    } catch (error) {
      this.logger.warn(
        `OCR could not read ${id}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return {};
    } finally {
      if (dir) {
        await rm(dir, { recursive: true, force: true }).catch(
          (error: Error) => {
            this.logger.warn(
              `Could not remove the OCR temporary files of ${id}: ${error.message}`,
            );
          },
        );
      }
    }
  }

  // Where a document's file is, and its original name; 404 when there is no such document or it has no file
  async original(
    id: string,
    sha256?: string,
  ): Promise<{ name: string; path: string }> {
    const { name, path } = await this.located(id, 'original', sha256);
    if (!name) throw new NotFoundException();
    return { name, path };
  }

  // Where a document's copy for the viewer is; 404 when the document has no copy
  async view(id: string, sha256?: string): Promise<{ path: string }> {
    const { path } = await this.located(id, 'view', sha256);
    return { path };
  }

  // The file the document names in `original` or `view`; 404 when it has none, or the hash is not a SHA-256
  private async located(
    id: string,
    field: 'original' | 'view',
    sha256?: string,
  ): Promise<{ name?: string; sha256: string; path: string }> {
    const { body } = await this.client.get(
      {
        index: INDEX,
        id,
        _source_includes: sha256 ? [field, 'original.sha256'] : field,
      },
      { ignore: [404] },
    );
    const source = body._source as
      | {
          original?: { name: string; sha256: string };
          view?: { sha256: string };
        }
      | undefined;
    const file = source?.[field];
    // An outdated hash answers 409 even when the new version has no viewer copy
    if (
      sha256 !== undefined &&
      (source?.original ?? file) &&
      source?.original?.sha256 !== sha256
    )
      throw new ConflictException(
        'The document has changed since this review. Search again.',
      );
    // The hash comes from the index: only a SHA-256 names a file
    if (!file || !/^[0-9a-f]{64}$/.test(file.sha256))
      throw new NotFoundException();
    const path = this.files.path(id, file.sha256);
    if (!(await Bun.file(path).exists())) throw new NotFoundException();
    return { ...file, path };
  }

  // The document, then its files; 404 when there was no such document, after deleting any file left of it
  deleteDocument(id: string): Promise<{ deleted: string }> {
    return this.inIdTurn(id, () =>
      this.inTurn(async () => {
        const { statusCode } = await this.client.delete(
          { index: INDEX, id, refresh: 'true' },
          { ignore: [404] },
        );
        await this.files.remove(id);
        if (statusCode === 404) throw new NotFoundException();
        return { deleted: id };
      }),
    );
  }

  // The index, then every file; the files are cleared even when the index is already gone, so a retry still empties the directory
  deleteIndex(): Promise<any> {
    return this.inTurn(async () => {
      const response = await this.client.indices
        .delete({ index: INDEX })
        .catch(async (error: unknown) => {
          if (error instanceof errors.ResponseError && error.statusCode === 404)
            await this.files.clear();
          throw error;
        });
      await this.files.clear();
      return response.body;
    });
  }
}
