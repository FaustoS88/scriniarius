import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { NotFoundException } from '@nestjs/common';
import { ApiResponse, Client, errors } from '@opensearch-project/opensearch';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { FilesService } from './files.service';
import { SearchService } from './search.service';

const sha256 = (data: string) =>
  createHash('sha256').update(data).digest('hex');
const upload = (text: string, originalname = 'harbour.pdf') => ({
  buffer: Buffer.from(text),
  originalname,
});
const openSearchError = (statusCode: number) =>
  new errors.ResponseError({
    body: {},
    statusCode,
    headers: {},
    meta: {},
  } as unknown as ApiResponse);

describe('SearchService', () => {
  const client = {
    search: mock(),
    index: mock(),
    get: mock(),
    delete: mock(),
    indices: { delete: mock() },
  };
  // A real files directory, in a temporary folder
  const dir = mkdtempSync(join(tmpdir(), 'scriniarius-files-'));
  Bun.env.FILES_DIR = dir;
  const files = new FilesService();
  delete Bun.env.FILES_DIR;
  const service = new SearchService(client as unknown as Client, files);
  const noHits = { body: { hits: { hits: [] } } };
  const stored = () => readdirSync(dir).sort();
  // bun's resolves and rejects wait for the promise themselves, so they take no await

  beforeEach(async () => {
    [
      client.search,
      client.index,
      client.get,
      client.delete,
      client.indices.delete,
    ].forEach((fn) => fn.mockReset());
    client.index.mockResolvedValue({ body: {} });
    await files.clear();
  });
  afterAll(() => rmSync(dir, { recursive: true }));

  it('asks for the documents holding all the words, in any field, with one highlighted fragment each', () => {
    const hits = [{ _id: 'harbour' }];
    client.search.mockResolvedValue({ body: { hits: { hits } } });

    expect(service.search('harbour survey', 10, 20)).resolves.toBe(hits);
    expect(client.search).toHaveBeenCalledWith({
      index: 'documents',
      ignore_unavailable: true,
      from: 10,
      size: 20,
      body: {
        query: {
          simple_query_string: {
            query: 'harbour survey',
            fields: ['*'],
            default_operator: 'and',
          },
        },
        highlight: {
          fields: { 'attachment.content': {}, body: {} },
          fragment_size: 160,
          number_of_fragments: 1,
        },
      },
    });
  });

  it('lists every document when the query is empty', async () => {
    client.search.mockResolvedValue(noHits);

    await service.search('', 0, 50);
    const [[sent]] = client.search.mock.calls as [
      [{ body: { query: object } }],
    ];
    expect(sent.body.query).toEqual({ match_all: {} });
  });

  it.each([
    [-5, 500, 0, 100],
    [3, -1, 3, 0],
  ])(
    'sends from %i and size %i as %i and %i, within what OpenSearch accepts',
    async (from, size, sentFrom, sentSize) => {
      client.search.mockResolvedValue(noHits);

      await service.search('harbour', from, size);
      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({ from: sentFrom, size: sentSize }),
      );
    },
  );

  it('lets an OpenSearch failure reach the caller instead of answering no hits', () => {
    client.search.mockRejectedValue(new Error('connection refused'));

    expect(service.search('harbour', 0, 50)).rejects.toThrow(
      'connection refused',
    );
  });

  it('indexes the file as base64 through the attachments pipeline, with its name, size and SHA-256, and makes the document searchable at once', async () => {
    const doc = { id: 'harbour', title: 'Harbour survey' };

    expect(await service.index(doc, upload('%PDF-', 'scan.pdf'))).toEqual({
      indexed: 'harbour',
    });
    expect(client.index).toHaveBeenCalledWith({
      index: 'documents',
      id: 'harbour',
      body: {
        id: 'harbour',
        title: 'Harbour survey',
        data: 'JVBERi0=',
        original: { name: 'scan.pdf', size: 5, sha256: sha256('%PDF-') },
      },
      pipeline: 'attachments',
      refresh: 'true',
    });
    expect(readFileSync(files.path('harbour', sha256('%PDF-')), 'utf8')).toBe(
      '%PDF-',
    );
  });

  it('indexes a document without a file as it is', async () => {
    const doc = { id: 'note-1', title: 'note', body: 'a lighthouse' };

    await service.index(doc);
    expect(client.index).toHaveBeenCalledWith(
      expect.objectContaining({ body: doc }),
    );
  });

  it('gives a document without an id a UUID, and answers with it', async () => {
    const { indexed } = await service.index({ title: 'note' }, upload('%PDF-'));

    expect(indexed).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    const [params] = client.index.mock.calls[0] as [{ id: string }];
    expect(params.id).toBe(indexed);
    expect(stored()).toEqual([`${sha256(indexed)}-${sha256('%PDF-')}`]);
  });

  it('keeps one file for an id: a new version replaces the file, and one without a file leaves none', async () => {
    await service.index({ id: 'harbour' }, upload('%PDF- first'));
    await service.index({ id: 'harbour' }, upload('%PDF- second'));
    expect(stored()).toEqual([
      `${sha256('harbour')}-${sha256('%PDF- second')}`,
    ]);

    await service.index({ id: 'harbour', body: 'no file now' });
    expect(stored()).toEqual([]);
  });

  it('deletes the file it wrote when indexing fails, and keeps the earlier one', async () => {
    await service.index({ id: 'harbour' }, upload('%PDF- first'));
    client.index.mockRejectedValueOnce(new Error('OpenSearch is down'));

    expect(
      service.index({ id: 'harbour' }, upload('%PDF- second')),
    ).rejects.toThrow('OpenSearch is down');
    expect(stored()).toEqual([`${sha256('harbour')}-${sha256('%PDF- first')}`]);
  });

  it('keeps the file when indexing the same file again fails, since the document still points at it', async () => {
    await service.index({ id: 'harbour' }, upload('%PDF- first'));
    client.index.mockRejectedValueOnce(new Error('OpenSearch is down'));

    expect(
      service.index({ id: 'harbour' }, upload('%PDF- first')),
    ).rejects.toThrow('OpenSearch is down');
    expect(stored()).toEqual([`${sha256('harbour')}-${sha256('%PDF- first')}`]);
  });

  it('makes an upload sent while the index is being dropped wait for it', async () => {
    let dropped!: () => void;
    client.indices.delete.mockReturnValue(
      new Promise((resolve) => {
        dropped = () => resolve({ body: { acknowledged: true } });
      }),
    );

    const drop = service.deleteIndex();
    const indexing = service.index({ id: 'harbour' }, upload('%PDF-'));
    await Bun.sleep(10);
    expect(client.index).not.toHaveBeenCalled();

    dropped();
    await drop;
    await indexing;
    expect(client.index).toHaveBeenCalledTimes(1);
    expect(stored()).toEqual([`${sha256('harbour')}-${sha256('%PDF-')}`]);
  });

  it("gives the original name and the path of a document's file", async () => {
    await service.index({ id: 'a/../b' }, upload('%PDF-', 'report.pdf'));
    client.get.mockResolvedValue({
      body: {
        found: true,
        _source: { original: { name: 'report.pdf', sha256: sha256('%PDF-') } },
      },
    });

    expect(await service.original('a/../b')).toEqual({
      name: 'report.pdf',
      path: files.path('a/../b', sha256('%PDF-')),
    });
    expect(client.get).toHaveBeenCalledWith(
      { index: 'documents', id: 'a/../b', _source_includes: 'original' },
      { ignore: [404] },
    );
  });

  it.each([
    ['there is no such document', { found: false }],
    ['the document has no file', { found: true, _source: {} }],
    [
      'its file is missing',
      {
        found: true,
        _source: { original: { name: 'gone.pdf', sha256: sha256('gone') } },
      },
    ],
  ])('answers 404 for a file when %s', (_case, body) => {
    client.get.mockResolvedValue({ body });

    expect(service.original('harbour')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('answers 404 when the stored hash is not a SHA-256, so no file outside the directory is served', () => {
    const outside = join(tmpdir(), `scriniarius-outside-${Date.now()}`);
    writeFileSync(outside, '%PDF-');
    client.get.mockResolvedValue({
      body: {
        found: true,
        _source: {
          original: { name: 'x.pdf', sha256: `x/../../${basename(outside)}` },
        },
      },
    });

    expect(service.original('harbour')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    rmSync(outside);
  });

  it('deletes a document, then its files', async () => {
    await service.index({ id: 'harbour' }, upload('%PDF-'));
    client.delete.mockResolvedValue({ statusCode: 200, body: {} });

    expect(await service.deleteDocument('harbour')).toEqual({
      deleted: 'harbour',
    });
    expect(client.delete).toHaveBeenCalledWith(
      { index: 'documents', id: 'harbour', refresh: 'true' },
      { ignore: [404] },
    );
    expect(stored()).toEqual([]);
  });

  it('answers 404 to deleting a document that is not there, and still deletes any file left of it', async () => {
    await service.index({ id: 'harbour' }, upload('%PDF-'));
    client.delete.mockResolvedValue({ statusCode: 404, body: {} });

    expect(service.deleteDocument('harbour')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(stored()).toEqual([]);
  });

  it('drops the documents index, then empties the files directory', async () => {
    await service.index({ id: 'harbour' }, upload('%PDF-'));
    await service.index({ id: 'lighthouse' }, upload('%PDF- light'));
    client.indices.delete.mockResolvedValue({ body: { acknowledged: true } });

    expect(await service.deleteIndex()).toEqual({ acknowledged: true });
    expect(client.indices.delete).toHaveBeenCalledWith({ index: 'documents' });
    expect(stored()).toEqual([]);
  });

  it('empties the files directory also when the index is already gone, and still fails', async () => {
    await service.index({ id: 'harbour' }, upload('%PDF-'));
    const gone = openSearchError(404);
    client.indices.delete.mockRejectedValue(gone);

    expect(service.deleteIndex()).rejects.toBe(gone);
    expect(stored()).toEqual([]);
  });

  it('keeps the files when OpenSearch fails to drop the index', async () => {
    await service.index({ id: 'harbour' }, upload('%PDF-'));
    const failure = openSearchError(500);
    client.indices.delete.mockRejectedValue(failure);

    expect(service.deleteIndex()).rejects.toBe(failure);
    expect(stored()).toEqual([`${sha256('harbour')}-${sha256('%PDF-')}`]);
  });
});
