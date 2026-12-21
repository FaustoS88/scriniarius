import {
  afterAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from 'bun:test';
import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { ApiResponse, Client, errors } from '@opensearch-project/opensearch';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { FilesService } from './files.service';
import { OcrService } from './ocr.service';
import { SearchService } from './search.service';

const sha256 = (data: string | Buffer) =>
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
    update: mock(),
    delete: mock(),
    indices: { delete: mock() },
  };
  // A real files directory, in a temporary folder
  const dir = mkdtempSync(join(tmpdir(), 'scriniarius-files-'));
  Bun.env.FILES_DIR = dir;
  const files = new FilesService();
  delete Bun.env.FILES_DIR;
  // Tesseract is faked; by default every file has its own text, which the pipeline reads
  const ocr = { read: mock(), pages: mock() };
  const service = new SearchService(
    client as unknown as Client,
    files,
    ocr as unknown as OcrService,
  );
  const noHits = { body: { hits: { hits: [] } } };
  const stored = () => readdirSync(dir).sort();
  // bun's resolves and rejects wait for the promise themselves, so they take no await

  beforeEach(async () => {
    [
      client.search,
      client.index,
      client.get,
      client.update,
      client.delete,
      client.indices.delete,
      ocr.read,
      ocr.pages,
    ].forEach((fn) => fn.mockReset());
    client.index.mockResolvedValue({ body: {} });
    ocr.read.mockResolvedValue(undefined);
    ocr.pages.mockResolvedValue([]);
    await files.clear();
  });
  afterAll(() => rmSync(dir, { recursive: true }));

  const withinASecond = <T>(promise: Promise<T>): Promise<T> => {
    let timer!: ReturnType<typeof setTimeout>;
    return Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('the operation waited for the reading')),
          1000,
        );
      }),
    ]).finally(() => clearTimeout(timer));
  };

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

  it('lists every document with its bill reading, file hash and without its text', async () => {
    const bill = { fields: [], checks: [] };
    client.search.mockResolvedValue({
      body: {
        hits: {
          hits: [
            {
              _id: 'a/b',
              _source: {
                title: 'a.pdf',
                bill,
                original: { sha256: sha256('bill') },
              },
            },
          ],
        },
      },
    });

    const docs = await service.billDocuments();
    expect(docs).toEqual([
      { id: 'a/b', title: 'a.pdf', bill, sha256: sha256('bill') },
    ]);
    expect(client.search).toHaveBeenCalledWith({
      index: 'documents',
      ignore_unavailable: true,
      size: 10_000,
      body: {
        query: { match_all: {} },
        _source: ['title', 'bill', 'original.sha256'],
      },
    });
  });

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

  it("reads the upload from a temporary file, then indexes the text it reads as the pipeline would, capped at the pipeline's 100,000 characters", async () => {
    const photo = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    let readPath = '';
    ocr.read.mockImplementation((path: string) => {
      readPath = path;
      expect(readFileSync(path)).toEqual(photo);
      expect(stored()).toEqual([]);
      return Promise.resolve({ text: 'a quokka'.padEnd(100_001, '.') });
    });

    await service.index(
      { id: 'scan' },
      { buffer: photo, originalname: 'quay.jpg' },
    );
    expect(ocr.read).toHaveBeenCalledWith(readPath, 'image/jpeg');
    expect(readPath).not.toBe(files.path('scan', sha256(photo)));
    expect(existsSync(readPath)).toBe(false);
    const [[{ body }]] = client.index.mock.calls as [
      [{ body: { attachment?: object; data?: string; original: object } }],
    ];
    expect(body.attachment).toEqual({
      content: 'a quokka'.padEnd(100_000, '.'),
      content_type: 'image/jpeg',
    });
    expect(body.data).toBeUndefined();
    expect(body.original).toEqual({
      name: 'quay.jpg',
      size: 4,
      sha256: sha256(photo),
    });
  });

  const billPages = [
    `DATOS DE LA FACTURA DE ELECTRICIDAD
IMPORTE FACTURA: 121,00 €
Nº Factura: 260000001
Fecha emisión factura: 25/09/2026
Periodo de consumo: Del 26/08/2026 al 21/09/2026
Fecha de cargo/fecha límite de pago: 30/09/2026
Consumo total: 100,000 kWh`,
    `DETALLE DE LA FACTURA
Cargo de prueba: P1 100,000 kWh 0,450000 €/kWh 45,00 €
Otro cargo: P2 100,000 kWh 0,450000 €/kWh 45,00 €
Término de Energía Activa: P1 60,000 kWh 0,100000 €/kWh 6,00 €
Término de Energía Activa: P2 40,000 kWh 0,100000 €/kWh 4,00 €
Base imponible 100,00 €
IVA (21%) 21,00 €`,
  ];

  it("keeps a text PDF's bill values after Tika has read the text, with their pages and checks", async () => {
    ocr.pages.mockResolvedValue(billPages);
    client.get.mockResolvedValue({
      body: {
        _source: {
          title: 'bill.pdf',
          attachment: { content: billPages.join('\n') },
        },
      },
    });

    await service.index({ id: 'bill' }, upload('%PDF-', 'bill.pdf'));

    const [pagesPath] = ocr.pages.mock.calls[0] as [string];
    expect(pagesPath).toContain('scriniarius-ocr-');
    expect(existsSync(pagesPath)).toBe(false);
    expect(client.get).toHaveBeenCalledWith({
      index: 'documents',
      id: 'bill',
    });
    expect(client.update).not.toHaveBeenCalled();
    const [[call]] = client.index.mock.calls.slice(1) as [
      [
        {
          index: string;
          id: string;
          refresh: string;
          body: {
            title: string;
            attachment: { content: string };
            bill: {
              fields: {
                name: string;
                value: string;
                page: number;
                confirmed: boolean;
              }[];
              checks: { name: string; ok: boolean; calculated: string }[];
            };
          };
        },
      ],
    ];
    expect(call.index).toBe('documents');
    expect(call.id).toBe('bill');
    expect(call.refresh).toBe('true');
    expect(call.body.title).toBe('bill.pdf');
    expect(call.body.attachment.content).toContain('DETALLE DE LA FACTURA');
    expect(call.body.bill.checks).toEqual([
      { name: 'total', ok: true, calculated: '12100' },
      { name: 'tax', ok: true, calculated: '2100' },
      { name: 'detail', ok: true, calculated: '10000' },
      { name: 'consumption', ok: true, calculated: '100000' },
    ]);
    expect(
      call.body.bill.fields.find((field) => field.name === 'issued'),
    ).toMatchObject({
      name: 'issued',
      value: '2026-09-25',
      page: 1,
      confirmed: true,
    });
    expect(
      call.body.bill.fields.find((field) => field.name === 'total'),
    ).toMatchObject({ name: 'total', value: '12100' });
  });

  it('does not confirm a bill field that only one text has', async () => {
    ocr.pages.mockResolvedValue(billPages);
    client.get.mockResolvedValue({
      body: {
        _source: {
          title: 'bill.pdf',
          attachment: {
            content: billPages.join('\n').replace('25/09/2026', '25/09/2027'),
          },
        },
      },
    });

    await service.index({ id: 'bill' }, upload('%PDF-', 'bill.pdf'));

    const [[{ body }]] = client.index.mock.calls.slice(1) as [
      [
        {
          body: { bill: { fields: { name: string; confirmed: boolean }[] } };
        },
      ],
    ];
    expect(
      body.bill.fields.find((field) => field.name === 'issued')?.confirmed,
    ).toBe(false);
  });

  it('leaves a bill field unconfirmed when arithmetic cannot close it and no second text confirms it', async () => {
    ocr.pages.mockResolvedValue(
      billPages.map((page) => page.replace('121,00 €', '122,00 €')),
    );
    client.get.mockResolvedValue({
      body: {
        _source: {
          title: 'bill.pdf',
          attachment: { content: billPages.join('\n') },
        },
      },
    });

    await service.index({ id: 'bill' }, upload('%PDF-', 'bill.pdf'));

    const [[{ body }]] = client.index.mock.calls.slice(1) as [
      [
        {
          body: { bill: { fields: { name: string; confirmed: boolean }[] } };
        },
      ],
    ];
    expect(
      body.bill.fields.find((field) => field.name === 'total')?.confirmed,
    ).toBe(false);
  });

  it('does not ask Tika for a plain text PDF and leaves it without bill fields', async () => {
    ocr.pages.mockResolvedValue(['harbour survey']);

    await service.index({ id: 'plain' }, upload('%PDF-'));

    expect(client.get).not.toHaveBeenCalled();
    expect(client.index).toHaveBeenCalledTimes(1);
  });

  it("keeps the upload when the bill's fields cannot be stored", async () => {
    const warn = spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    ocr.pages.mockResolvedValue(billPages);
    client.get.mockRejectedValue(new Error('OpenSearch unavailable'));

    expect(await service.index({ id: 'bill' }, upload('%PDF-'))).toEqual({
      indexed: 'bill',
    });
    expect(warn).toHaveBeenCalledWith(
      'Could not confirm the bill fields of bill: OpenSearch unavailable',
    );
    warn.mockRestore();
  });

  it('indexes the file through the pipeline when Tesseract fails, and logs why', async () => {
    const warn = spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    ocr.read.mockRejectedValue(new Error('tesseract failed: no pix returned'));

    await service.index({ id: 'scan' }, upload('%PDF- scanned'));
    const [[{ body }]] = client.index.mock.calls as [
      [{ body: { attachment?: object; data?: string } }],
    ];
    expect(body.data).toBe(Buffer.from('%PDF- scanned').toString('base64'));
    expect(body.attachment).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      'OCR could not read scan: tesseract failed: no pix returned',
    );
    warn.mockRestore();
  });

  it('indexes the file through the pipeline when the OCR temporary directory cannot be made, and logs why', async () => {
    const warn = spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const temporary = process.env.TMPDIR;
    process.env.TMPDIR = join(dir, 'missing');
    try {
      await service.index({ id: 'scan' }, upload('%PDF- scanned'));
    } finally {
      if (temporary === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = temporary;
    }
    const [[{ body }]] = client.index.mock.calls as [
      [{ body: { attachment?: object; data?: string } }],
    ];
    expect(body.data).toBe(Buffer.from('%PDF- scanned').toString('base64'));
    expect(body.attachment).toBeUndefined();
    expect(ocr.read).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('OCR could not read scan:'),
    );
    warn.mockRestore();
  });

  it('keeps the copy for the viewer beside the file and records its SHA-256', async () => {
    const view = Buffer.from('%PDF- the text over the scan');
    ocr.read.mockResolvedValue({ text: 'a quokka', view });

    await service.index({ id: 'scan' }, upload('%PDF- scan', 'scan.pdf'));
    const [[{ body }]] = client.index.mock.calls as [
      [{ body: { attachment?: object; view?: object; original: object } }],
    ];
    expect(body.view).toEqual({ sha256: sha256(view) });
    expect(body.attachment).toEqual({
      content: 'a quokka',
      content_type: 'application/pdf',
    });
    expect(stored()).toEqual(
      [
        `${sha256('scan')}-${sha256('%PDF- scan')}`,
        `${sha256('scan')}-${sha256(view)}`,
      ].sort(),
    );
    expect(readFileSync(files.path('scan', sha256(view)), 'utf8')).toBe(
      view.toString(),
    );
  });

  it('keeps the copy for the viewer of a photo, with its text', async () => {
    const view = Buffer.from('%PDF- the photo');
    ocr.read.mockResolvedValue({ text: 'a pangolin', view });
    const photo = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

    await service.index(
      { id: 'photo' },
      { buffer: photo, originalname: 'photo.jpg' },
    );
    const [[{ body }]] = client.index.mock.calls as [
      [{ body: { attachment?: object; view?: object } }],
    ];
    expect(body.view).toEqual({ sha256: sha256(view) });
    expect(body.attachment).toEqual({
      content: 'a pangolin',
      content_type: 'image/jpeg',
    });
    expect(stored()).toContain(`${sha256('photo')}-${sha256(view)}`);
  });

  it('indexes the text when no copy for the viewer was made', async () => {
    ocr.read.mockResolvedValue({ text: 'a quokka' });

    await service.index({ id: 'scan' }, upload('%PDF- scan'));
    const [[{ body }]] = client.index.mock.calls as [
      [{ body: { attachment?: { content?: string }; view?: object } }],
    ];
    expect(body.attachment?.content).toBe('a quokka');
    expect(body.view).toBeUndefined();
    expect(stored()).toEqual([`${sha256('scan')}-${sha256('%PDF- scan')}`]);
  });

  it('indexes the text when the viewer copy cannot be stored, and logs why', async () => {
    const warn = spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const view = Buffer.from('%PDF- copy');
    ocr.read.mockResolvedValue({ text: 'a quokka', view });
    let calls = 0;
    const originalStore = files.store.bind(files);
    const store = spyOn(files, 'store').mockImplementation((id, content) => {
      if (calls++ === 0) return originalStore(id, content);
      return Promise.reject(new Error('disk full'));
    });

    await service.index({ id: 'scan' }, upload('%PDF- scan'));
    const [[{ body }]] = client.index.mock.calls as [
      [{ body: { attachment?: { content?: string }; view?: object } }],
    ];
    expect(body.attachment?.content).toBe('a quokka');
    expect(body.view).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      'Could not store the viewer copy of scan: disk full',
    );
    expect(stored()).toEqual([`${sha256('scan')}-${sha256('%PDF- scan')}`]);
    store.mockRestore();
    warn.mockRestore();
  });

  it('removes the old copy when the document is replaced', async () => {
    ocr.read.mockResolvedValueOnce({
      text: 'a quokka',
      view: Buffer.from('%PDF- copy'),
    });
    await service.index({ id: 'scan' }, upload('%PDF- scan'));
    await service.index({ id: 'scan' }, upload('%PDF- digital'));

    expect(stored()).toEqual([`${sha256('scan')}-${sha256('%PDF- digital')}`]);
  });

  it('deletes the copy for the viewer when the document is deleted', async () => {
    ocr.read.mockResolvedValue({
      text: 'a quokka',
      view: Buffer.from('%PDF- copy'),
    });
    await service.index({ id: 'scan' }, upload('%PDF- scan'));
    client.delete.mockResolvedValue({ statusCode: 200, body: {} });

    await service.deleteDocument('scan');
    expect(stored()).toEqual([]);
  });

  it('deletes the copy it wrote when indexing fails', async () => {
    ocr.read.mockResolvedValue({
      text: 'a quokka',
      view: Buffer.from('%PDF- copy'),
    });
    client.index.mockRejectedValueOnce(new Error('OpenSearch is down'));

    // Bun's matcher waits for the promise; Promise.resolve lets the test await that before reading the files
    await Promise.resolve(
      expect(
        service.index({ id: 'scan' }, upload('%PDF- scan')),
      ).rejects.toThrow('OpenSearch is down'),
    );
    expect(stored()).toEqual([]);
  });

  it('keeps the files when indexing the same scan again fails, since the document still points at them', async () => {
    ocr.read.mockResolvedValue({
      text: 'a quokka',
      view: Buffer.from('%PDF- copy'),
    });
    await service.index({ id: 'scan' }, upload('%PDF- scan'));
    client.index.mockRejectedValueOnce(new Error('OpenSearch is down'));

    await Promise.resolve(
      expect(
        service.index({ id: 'scan' }, upload('%PDF- scan')),
      ).rejects.toThrow('OpenSearch is down'),
    );
    expect(stored()).toHaveLength(2);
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

  it('answers a delete for another document while a scan is being read', async () => {
    let finishRead!: () => void;
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    ocr.read.mockImplementation(() => {
      readStarted();
      return new Promise((resolve) => {
        finishRead = () => resolve({ text: 'a quokka' });
      });
    });
    client.delete.mockResolvedValue({ statusCode: 200, body: {} });

    const indexing = service.index({ id: 'scan' }, upload('%PDF- scan'));
    await started;
    await withinASecond(service.deleteDocument('other'));

    expect(client.delete).toHaveBeenCalledTimes(1);
    expect(client.index).not.toHaveBeenCalled();

    finishRead();
    await indexing;
    expect(client.index).toHaveBeenCalledTimes(1);
    expect(stored()).toEqual([`${sha256('scan')}-${sha256('%PDF- scan')}`]);
  });

  it('reads the pages of a text PDF before taking the write queue', async () => {
    let finishPages!: () => void;
    let pagesStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      pagesStarted = resolve;
    });
    ocr.pages.mockImplementation(() => {
      pagesStarted();
      return new Promise((resolve) => {
        finishPages = () => resolve([]);
      });
    });
    client.delete.mockResolvedValue({ statusCode: 200, body: {} });

    const indexing = service.index({ id: 'bill' }, upload('%PDF-', 'bill.pdf'));
    await started;
    await withinASecond(service.deleteDocument('other'));

    expect(client.delete).toHaveBeenCalledTimes(1);
    expect(client.index).not.toHaveBeenCalled();

    finishPages();
    await indexing;
    expect(client.index).toHaveBeenCalledTimes(1);
  });

  it('waits for the upload of an id before deleting that id', async () => {
    let finishRead!: () => void;
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    ocr.read.mockImplementation(() => {
      readStarted();
      return new Promise((resolve) => {
        finishRead = () => resolve({ text: 'a quokka' });
      });
    });
    client.delete.mockResolvedValue({ statusCode: 200, body: {} });

    const indexing = service.index({ id: 'scan' }, upload('%PDF- scan'));
    await started;
    const deleting = service.deleteDocument('scan');
    await Bun.sleep(10);
    expect(client.delete).not.toHaveBeenCalled();

    finishRead();
    await Promise.all([indexing, deleting]);
    expect(client.index).toHaveBeenCalledTimes(1);
    expect(client.delete).toHaveBeenCalledTimes(1);
    expect(client.index.mock.invocationCallOrder[0]).toBeLessThan(
      client.delete.mock.invocationCallOrder[0],
    );
    expect(stored()).toEqual([]);
  });

  it('drops the index while a scan is being read', async () => {
    let finishRead!: () => void;
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    ocr.read.mockImplementation(() => {
      readStarted();
      return new Promise((resolve) => {
        finishRead = () => resolve({ text: 'a quokka' });
      });
    });
    client.indices.delete.mockResolvedValue({ body: { acknowledged: true } });

    const indexing = service.index({ id: 'scan' }, upload('%PDF- scan'));
    await started;
    const dropping = service.deleteIndex();
    await withinASecond(dropping);
    expect(client.indices.delete).toHaveBeenCalledTimes(1);

    finishRead();
    await Promise.all([indexing, dropping]);
    expect(client.index).toHaveBeenCalledTimes(1);
    expect(client.indices.delete.mock.invocationCallOrder[0]).toBeLessThan(
      client.index.mock.invocationCallOrder[0],
    );
  });

  it('reads uploads of the same id one after the other, in the order they came', async () => {
    let finishFirst!: () => void;
    let firstStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    let reads = 0;
    ocr.read.mockImplementation(() => {
      if (reads++ === 0) {
        firstStarted();
        return new Promise((resolve) => {
          finishFirst = () => resolve({ text: 'a quokka' });
        });
      }
      return Promise.resolve({ text: 'a pangolin' });
    });

    const first = service.index({ id: 'scan' }, upload('%PDF- first'));
    await started;
    const second = service.index({ id: 'scan' }, upload('%PDF- second'));
    await Bun.sleep(10);
    expect(ocr.read).toHaveBeenCalledTimes(1);

    finishFirst();
    await Promise.all([first, second]);
    expect(ocr.read).toHaveBeenCalledTimes(2);
    expect(stored()).toEqual([`${sha256('scan')}-${sha256('%PDF- second')}`]);
  });

  it('lets a write waiting behind the dropped upload index after the drop', async () => {
    let finishRead!: () => void;
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    ocr.read.mockImplementation(() => {
      readStarted();
      return new Promise((resolve) => {
        finishRead = () => resolve({ text: 'a quokka' });
      });
    });
    client.indices.delete.mockResolvedValue({ body: { acknowledged: true } });

    const uploading = service.index({ id: 'scan' }, upload('%PDF- scan'));
    await started;
    const writing = service.index({ id: 'scan', body: 'a note' });
    const dropping = service.deleteIndex();
    await withinASecond(dropping);
    expect(client.index).not.toHaveBeenCalled();

    finishRead();
    await Promise.all([uploading, writing]);
    expect(client.index).toHaveBeenCalledTimes(2);
    expect(client.indices.delete.mock.invocationCallOrder[0]).toBeLessThan(
      client.index.mock.invocationCallOrder[0],
    );
  });

  it('reads uploads of different ids one after the other', async () => {
    let finishRead!: () => void;
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    ocr.read.mockImplementationOnce(() => {
      readStarted();
      return new Promise((resolve) => {
        finishRead = () => resolve({ text: 'a quokka' });
      });
    });

    const first = service.index({ id: 'scan' }, upload('%PDF- first'));
    await started;
    const second = service.index({ id: 'other' }, upload('%PDF- second'));
    await Bun.sleep(10);
    expect(ocr.read).toHaveBeenCalledTimes(1);

    finishRead();
    await Promise.all([first, second]);
    expect(ocr.read).toHaveBeenCalledTimes(2);
    expect(stored()).toHaveLength(2);
  });

  it('lets a later upload of the same id run after one fails', async () => {
    client.index.mockRejectedValueOnce(new Error('OpenSearch is down'));

    await Promise.resolve(
      expect(
        service.index({ id: 'scan' }, upload('%PDF- first')),
      ).rejects.toThrow('OpenSearch is down'),
    );
    await service.index({ id: 'scan' }, upload('%PDF- second'));
    expect(client.index).toHaveBeenCalledTimes(2);
    expect(stored()).toEqual([`${sha256('scan')}-${sha256('%PDF- second')}`]);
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

  it("gives the path of a document's copy for the viewer", async () => {
    const view = Buffer.from('%PDF- the text over the scan');
    await files.store('scan', view);
    client.get.mockResolvedValue({
      body: {
        found: true,
        _source: { view: { sha256: sha256(view) } },
      },
    });

    expect(await service.view('scan')).toEqual({
      path: files.path('scan', sha256(view)),
    });
    expect(client.get).toHaveBeenCalledWith(
      { index: 'documents', id: 'scan', _source_includes: 'view' },
      { ignore: [404] },
    );
  });

  it('serves the original and viewer files only for the file version an evidence link names', async () => {
    const original = Buffer.from('%PDF- original');
    const view = Buffer.from('%PDF- with text');
    const originalSha = sha256(original);
    const viewSha = sha256(view);
    await files.store('harbour', original);
    await files.store('harbour', view);
    client.get.mockResolvedValue({
      body: {
        found: true,
        _source: {
          original: { name: 'report.pdf', sha256: originalSha },
          view: { sha256: viewSha },
        },
      },
    });

    expect(await service.original('harbour', originalSha)).toEqual({
      name: 'report.pdf',
      path: files.path('harbour', originalSha),
    });
    expect(await service.view('harbour', originalSha)).toEqual({
      path: files.path('harbour', viewSha),
    });

    const originalFailure = await service
      .original('harbour', sha256('another file'))
      .catch((error: unknown) => error);
    expect(originalFailure).toBeInstanceOf(ConflictException);
    const viewFailure = await service
      .view('harbour', sha256('another file'))
      .catch((error: unknown) => error);
    expect(viewFailure).toBeInstanceOf(ConflictException);
    expect(client.get).toHaveBeenCalledWith(
      {
        index: 'documents',
        id: 'harbour',
        _source_includes: ['original', 'original.sha256'],
      },
      { ignore: [404] },
    );
  });

  it('says the document has changed when the new file has no viewer copy', async () => {
    const original = Buffer.from('%PDF- digital');
    await files.store('scan', original);
    client.get.mockResolvedValue({
      body: {
        found: true,
        _source: { original: { name: 'scan.pdf', sha256: sha256(original) } },
      },
    });

    expect(
      await service
        .view('scan', sha256('the scan'))
        .catch((error: unknown) => error),
    ).toBeInstanceOf(ConflictException);
    expect(
      await service
        .view('scan', sha256(original))
        .catch((error: unknown) => error),
    ).toBeInstanceOf(NotFoundException);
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

  it.each([
    ['there is no such document', { found: false }],
    ['the document has no copy', { found: true, _source: {} }],
    [
      'its copy is missing',
      { found: true, _source: { view: { sha256: sha256('gone') } } },
    ],
  ])('answers 404 for a viewer copy when %s', (_case, body) => {
    client.get.mockResolvedValue({ body });

    expect(service.view('harbour')).rejects.toBeInstanceOf(NotFoundException);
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
    expect(service.view('harbour')).rejects.toBeInstanceOf(NotFoundException);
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
