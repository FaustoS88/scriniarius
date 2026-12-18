import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
} from 'bun:test';
import {
  ConflictException,
  INestApplication,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client } from '@opensearch-project/opensearch';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './app.module';
import { AuthService, SESSION_COOKIE } from './auth.service';
import { SearchService } from './search.service';

// Reads any answer as bytes, whatever its type
function bytes(
  res: request.Response,
  done: (e: Error | null, b: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
}

// The real module over HTTP, with the service faked and files in a temporary folder
describe('DocumentsController', () => {
  const service = { original: mock(), view: mock(), deleteDocument: mock() };
  const dir = mkdtempSync(join(tmpdir(), 'scriniarius-served-'));
  let app: INestApplication<App>;

  // Every request here comes signed in; the routes without a session are tested in auth.controller.spec.ts
  let session = '';
  const signedIn = () =>
    request.agent(app.getHttpServer()).set('Cookie', session);

  beforeAll(async () => {
    Bun.env.SCRINIARIUS_PASSWORD = 'test-password';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Client)
      .useValue({})
      .overrideProvider(SearchService)
      .useValue(service)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    session = `${SESSION_COOKIE}=${app.get(AuthService).signIn('test-password', 'test')}`;
  });

  afterAll(async () => {
    await app.close();
    rmSync(dir, { recursive: true });
  });
  beforeEach(() => Object.values(service).forEach((fn) => fn.mockReset()));

  function serve(name: string, content: string) {
    const path = join(dir, 'stored');
    writeFileSync(path, content);
    service.original.mockResolvedValue({ name, path });
  }

  function serveView(content: string) {
    const path = join(dir, 'viewed');
    writeFileSync(path, content);
    service.view.mockResolvedValue({ path });
  }

  it('serves a PDF inline as application/pdf, under its original name, with nosniff', async () => {
    serve('report.pdf', '%PDF-1.4 the aardvark');

    const res = await signedIn()
      .get('/documents/report/file')
      .buffer(true)
      .parse(bytes)
      .expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(
      `inline; filename="report.pdf"; filename*=UTF-8''report.pdf`,
    );
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-length']).toBe('21');
    expect((res.body as Buffer).toString()).toBe('%PDF-1.4 the aardvark');
    expect(service.original).toHaveBeenCalledWith('report', undefined);
  });

  it('serves any other file as an application/octet-stream attachment, with nosniff', async () => {
    serve('page.html', '<script>alert(1)</script>');

    const res = await signedIn()
      .get('/documents/page/file')
      .buffer(true)
      .parse(bytes)
      .expect(200);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="page.html"; filename*=UTF-8''page.html`,
    );
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('gives a name that is not ASCII in full as UTF-8, and in ASCII beside it', async () => {
    serve(`ricevuta è "1".pdf`, '%PDF-1.4');

    const res = await signedIn().get('/documents/receipt/file').expect(200);
    expect(res.headers['content-disposition']).toBe(
      `inline; filename="ricevuta _ _1_.pdf"; filename*=UTF-8''ricevuta%20%C3%A8%20%221%22.pdf`,
    );
  });

  it('passes an id holding / sent as %2F to the service whole', async () => {
    serve('report.pdf', '%PDF-1.4');

    await signedIn().get('/documents/a%2F..%2Fb/file').expect(200);
    expect(service.original).toHaveBeenCalledWith('a/../b', undefined);
  });

  it('answers 404 when the document has no file', async () => {
    service.original.mockRejectedValue(new NotFoundException());

    await signedIn().get('/documents/note-1/file').expect(404);
    expect(service.original).toHaveBeenCalledWith('note-1', undefined);
  });

  it('serves the copy for the viewer as a PDF inline, with nosniff', async () => {
    const content = '%PDF-1.4 the text over the scan';
    serveView(content);

    const res = await signedIn()
      .get('/documents/scan/view')
      .buffer(true)
      .parse(bytes)
      .expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe('inline');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-length']).toBe(
      String(Buffer.byteLength(content)),
    );
    expect((res.body as Buffer).toString()).toBe(content);
    expect(service.view).toHaveBeenCalledWith('scan', undefined);
  });

  it('answers 404 when the document has no copy for the viewer', async () => {
    service.view.mockRejectedValue(new NotFoundException());

    await signedIn().get('/documents/note-1/view').expect(404);
    expect(service.view).toHaveBeenCalledWith('note-1', undefined);
  });

  it('passes an id holding / sent as %2F to the viewer route whole', async () => {
    serveView('%PDF-1.4');

    await signedIn().get('/documents/a%2F..%2Fb/view').expect(200);
    expect(service.view).toHaveBeenCalledWith('a/../b', undefined);
  });

  it('passes the file hash an evidence link names to the file and viewer routes', async () => {
    const sha256 = 'a'.repeat(64);
    serve('report.pdf', '%PDF-1.4');
    serveView('%PDF-1.4');

    await signedIn().get(`/documents/report/file?sha256=${sha256}`).expect(200);
    await signedIn().get(`/documents/scan/view?sha256=${sha256}`).expect(200);

    expect(service.original).toHaveBeenCalledWith('report', sha256);
    expect(service.view).toHaveBeenCalledWith('scan', sha256);
  });

  it('answers 409 when the evidence link names another version of the document', async () => {
    service.original.mockRejectedValue(
      new ConflictException(
        'The document has changed since this review. Search again.',
      ),
    );

    const res = await signedIn()
      .get(`/documents/report/file?sha256=${'b'.repeat(64)}`)
      .expect(409);
    expect((res.body as { message?: string }).message).toBe(
      'The document has changed since this review. Search again.',
    );
  });

  it('deletes one document and answers with its id', async () => {
    service.deleteDocument.mockResolvedValue({ deleted: 'a/b' });

    await signedIn().delete('/documents/a%2Fb').expect(200, { deleted: 'a/b' });
    expect(service.deleteDocument).toHaveBeenCalledWith('a/b');
  });
});
