import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from 'bun:test';
import { INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ApiResponse, Client, errors } from '@opensearch-project/opensearch';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './app.module';
import { AuthService, SESSION_COOKIE } from './auth.service';
import { SearchService, type Upload } from './search.service';

// An OpenSearch error as the client throws it, with the request's Authorization header inside
function openSearchError(statusCode: number, body: unknown) {
  return new errors.ResponseError({
    body,
    statusCode,
    headers: {},
    meta: {
      request: { params: { headers: { authorization: 'ApiKey test-key' } } },
    },
  } as unknown as ApiResponse);
}

// The real module over HTTP, with the service faked: routes, paging, validation and the OpenSearch error filter
describe('SearchController', () => {
  const service = {
    search: mock(),
    index: mock(),
    deleteIndex: mock(),
  };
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

  afterAll(() => app.close());
  beforeEach(() => Object.values(service).forEach((fn) => fn.mockReset()));

  it('passes the words and the paging to the service', async () => {
    service.search.mockResolvedValue([{ _id: 'harbour' }]);

    await signedIn()
      .get('/search?q=harbour&from=10&size=20')
      .expect(200, [{ _id: 'harbour' }]);
    expect(service.search).toHaveBeenCalledWith('harbour', 10, 20);
  });

  it('asks for the first 50 documents when the request gives no words or paging', async () => {
    service.search.mockResolvedValue([]);

    await signedIn().get('/search').expect(200, []);
    expect(service.search).toHaveBeenCalledWith('', 0, 50);
  });

  it('answers 400 to paging that is not a number', async () => {
    await signedIn().get('/search?size=ten').expect(400);
    expect(service.search).not.toHaveBeenCalled();
  });

  it('indexes a document and answers with its id', async () => {
    const doc = {
      id: 'note-1',
      title: 'note',
      body: 'a lighthouse',
      tags: ['sea'],
    };
    service.index.mockResolvedValue({ indexed: 'note-1' });

    await signedIn()
      .post('/search/index')
      .send(doc)
      .expect(201, { indexed: 'note-1' });
    expect(service.index).toHaveBeenCalledWith(doc, undefined);
  });

  it('indexes a document with an id of exactly 512 bytes', async () => {
    // An emoji is four bytes in UTF-8 and two characters in JavaScript
    const id = '😀'.repeat(128);
    service.index.mockResolvedValue({ indexed: id });

    await signedIn()
      .post('/search/index')
      .send({ id, title: 'note' })
      .expect(201);
    const [doc] = service.index.mock.calls[0] as [{ id: string }];
    expect(doc.id).toBe(id);
  });

  it('indexes a file sent as multipart, with the fields beside it', async () => {
    service.index.mockResolvedValue({ indexed: 'harbour' });

    await signedIn()
      .post('/search/index')
      .field('id', 'harbour')
      .field('title', 'harbour.pdf')
      .attach('file', Buffer.from('%PDF-1.4 harbour'), 'harbour.pdf')
      .expect(201, { indexed: 'harbour' });
    const [doc, file] = service.index.mock.calls[0] as [object, Upload];
    expect({ ...doc }).toEqual({ id: 'harbour', title: 'harbour.pdf' });
    expect(file.buffer.toString()).toBe('%PDF-1.4 harbour');
    expect(file.originalname).toBe('harbour.pdf');
  });

  it("keeps a file's name that is not ASCII as it was sent", async () => {
    service.index.mockResolvedValue({ indexed: 'receipt' });

    await signedIn()
      .post('/search/index')
      .attach('file', Buffer.from('%PDF-1.4'), 'ricevuta è €.pdf')
      .expect(201);
    const [, file] = service.index.mock.calls[0] as [object, Upload];
    expect(file.originalname).toBe('ricevuta è €.pdf');
  });

  it.each([
    ['one tag', ['sea']],
    ['two tags', ['sea', 'harbour']],
  ])(
    'passes %s sent as multipart to the service as a list',
    async (_case, tags) => {
      service.index.mockResolvedValue({ indexed: 'harbour' });

      // superagent sends one `tags` part for each item of the list
      await signedIn()
        .post('/search/index')
        .field('title', 'harbour.pdf')
        .field('tags', tags)
        .expect(201, { indexed: 'harbour' });
      const [doc] = service.index.mock.calls[0] as [{ tags: unknown }];
      expect(doc.tags).toEqual(tags);
    },
  );

  it.each([
    ['empty', ''],
    ['only spaces', '   '],
    ['over 512 bytes', '€'.repeat(171)],
  ])('answers 400 to an id sent as multipart that is %s', async (_case, id) => {
    await signedIn()
      .post('/search/index')
      .field('id', id)
      .attach('file', Buffer.from('%PDF-1.4'), 'note.pdf')
      .expect(400);
    expect(service.index).not.toHaveBeenCalled();
  });

  it('answers 400 to a text field over 100 KB', async () => {
    await signedIn()
      .post('/search/index')
      .field('body', 'a'.repeat(100 * 1024 + 1))
      .attach('file', Buffer.from('%PDF-1.4'), 'note.pdf')
      .expect(400);
    expect(service.index).not.toHaveBeenCalled();
  });

  it.each([
    ['a text file named .pdf', Buffer.from('an aardvark\n'), 'note.pdf'],
    ['an HTML page', Buffer.from('<!doctype html><p>hi'), 'page.html'],
  ])('answers 415 to %s, before the service', async (_, content, name) => {
    await signedIn()
      .post('/search/index')
      .attach('file', content, name)
      .expect(415, {
        message: 'Only PDF, JPEG and PNG files can be indexed',
        error: 'Unsupported Media Type',
        statusCode: 415,
      });
    expect(service.index).not.toHaveBeenCalled();
  });

  // multer 2 gives busboy one byte more than its fileSize, so the limit itself is taken
  it('takes a file of exactly 50 MiB', async () => {
    service.index.mockResolvedValue({ indexed: 'big' });

    await signedIn()
      .post('/search/index')
      .attach(
        'file',
        Buffer.concat([
          Buffer.from('%PDF-'),
          Buffer.alloc(50 * 1024 * 1024 - 5),
        ]),
        'big.pdf',
      )
      .expect(201);
    const [, file] = service.index.mock.calls[0] as [object, Upload];
    expect(file.buffer.length).toBe(50 * 1024 * 1024);
  });

  it('answers 413 to a file over 50 MiB', async () => {
    await signedIn()
      .post('/search/index')
      .attach('file', Buffer.alloc(50 * 1024 * 1024 + 1), 'big.pdf')
      .expect(413);
    expect(service.index).not.toHaveBeenCalled();
  });

  it.each([
    ['a field the API does not know', { title: 'note', author: 'someone' }],
    ['a title that is not text', { title: 42 }],
    ['an empty list of tags', { title: 'note', tags: [] }],
    ['an empty id', { id: '', title: 'note' }],
    ['an id of only spaces', { id: '   ', title: 'note' }],
    ['an id over 512 bytes', { id: 'a'.repeat(513), title: 'note' }],
    [
      'an id of 171 characters that take 513 bytes',
      { id: '€'.repeat(171), title: 'note' },
    ],
    // The OpenSearch client puts the id in the URL, where a lone surrogate throws
    ['an id that is not valid Unicode', { id: '\ud800', title: 'note' }],
    [
      'a file as base64 inside JSON',
      { title: 'harbour.pdf', data: 'JVBERi0=' },
    ],
    // The API sets them itself from the uploaded file
    [
      "the file's fields",
      {
        title: 'harbour.pdf',
        original: { name: 'harbour.pdf', size: 5, sha256: 'abc' },
      },
    ],
    [
      'a copy for the viewer set by the client',
      { title: 'harbour.pdf', view: { sha256: 'abc' } },
    ],
  ])('answers 400 to a document with %s', async (_case, doc) => {
    await signedIn().post('/search/index').send(doc).expect(400);
    expect(service.index).not.toHaveBeenCalled();
  });

  it('deletes the index', async () => {
    service.deleteIndex.mockResolvedValue({ acknowledged: true });

    await signedIn()
      .delete('/search/index')
      .expect(200, { acknowledged: true });
  });

  it('answers 400 with the reason when OpenSearch refuses the input', async () => {
    service.search.mockRejectedValue(
      openSearchError(400, {
        error: {
          type: 'illegal_argument_exception',
          root_cause: [
            {
              type: 'illegal_argument_exception',
              reason: 'Result window is too large',
            },
          ],
        },
      }),
    );

    await signedIn().get('/search?q=harbour&from=20000').expect(400, {
      statusCode: 400,
      message:
        'illegal_argument_exception: [illegal_argument_exception] Reason: Result window is too large',
    });
  });

  it('answers 429 when OpenSearch is too busy to take a document', async () => {
    service.index.mockRejectedValue(
      openSearchError(429, { error: { type: 'rejected_execution_exception' } }),
    );

    await signedIn().post('/search/index').send({ title: 'note' }).expect(429, {
      statusCode: 429,
      message: 'OpenSearch is busy, try again',
    });
  });

  it('answers 500 to any other OpenSearch failure and logs it without the request headers', async () => {
    const log = spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    service.search.mockRejectedValue(openSearchError(401, 'Unauthorized'));

    await signedIn()
      .get('/search?q=harbour')
      .expect(500, { statusCode: 500, message: 'Internal server error' });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('ResponseError 401: Response Error');
    expect(JSON.stringify(log.mock.calls)).not.toContain('test-key');
    log.mockRestore();
  });
});
