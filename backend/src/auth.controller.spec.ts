import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
} from 'bun:test';
import { INestApplication, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client } from '@opensearch-project/opensearch';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './app.module';
import { SearchService } from './search.service';

const PASSWORD = 'test-password';
const PAGE = 'http://localhost:5173';

// The real module over HTTP, with the search service faked: sign-in, sign-out, the session check and the Origin check
describe('AuthController and AuthGuard', () => {
  const service = {
    search: mock(),
    index: mock(),
    deleteIndex: mock(),
    original: mock(),
    view: mock(),
    deleteDocument: mock(),
    billDocuments: mock(),
  };
  let app: INestApplication<App>;
  let session = '';
  const http = () => request(app.getHttpServer());

  // Each route that reads or changes documents, with the status it answers once signed in
  const routes = () =>
    [
      [http().get('/search?q=harbour'), 200],
      [http().post('/search/index').send({ title: 'harbour' }), 201],
      [http().delete('/search/index'), 200],
      [http().get('/documents/harbour/file'), 404],
      [http().get('/documents/harbour/view'), 404],
      [http().delete('/documents/harbour'), 200],
      [http().get('/bill-review'), 200],
    ] as const;

  // The page's address is fixed here, whatever the developer exports
  const exported = Bun.env.PAGE_URL;
  beforeAll(async () => {
    Bun.env.SCRINIARIUS_PASSWORD = PASSWORD;
    Bun.env.PAGE_URL = PAGE;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Client)
      .useValue({})
      .overrideProvider(SearchService)
      .useValue(service)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    const res = await http().post('/auth/login').send({ password: PASSWORD });
    session = res.headers['set-cookie'][0].split(';')[0];
  });

  afterAll(async () => {
    await app.close();
    if (exported === undefined) delete Bun.env.PAGE_URL;
    else Bun.env.PAGE_URL = exported;
  });
  beforeEach(() => {
    Object.values(service).forEach((fn) => fn.mockReset());
    service.search.mockResolvedValue([]);
    service.index.mockResolvedValue({ indexed: 'harbour' });
    service.deleteIndex.mockResolvedValue({ acknowledged: true });
    service.original.mockRejectedValue(new NotFoundException());
    service.view.mockRejectedValue(new NotFoundException());
    service.deleteDocument.mockResolvedValue({ deleted: 'harbour' });
    service.billDocuments.mockResolvedValue([]);
  });

  it('answers 401 on every document route without the cookie, and serves it with the cookie', async () => {
    for (const [req] of routes()) await req.expect(401);
    for (const fn of Object.values(service)) expect(fn).not.toHaveBeenCalled();

    for (const [req, ok] of routes())
      await req.set('Cookie', session).expect(ok);
  });

  it('sets a session cookie, HttpOnly and SameSite=Strict, for seven days, and takes the password as JSON or as a form', async () => {
    const res = await http()
      .post('/auth/login')
      .send({ password: PASSWORD })
      .expect(204);
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toStartWith('scriniarius_session=');
    expect(cookie).toContain('Max-Age=604800');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');

    await http()
      .post('/auth/login')
      .type('form')
      .send({ password: PASSWORD })
      .expect(204);
  });

  it('clears the cookie on sign-out', async () => {
    const res = await http().post('/auth/logout').expect(204);
    expect(res.headers['set-cookie'][0]).toStartWith('scriniarius_session=;');
    expect(res.headers['set-cookie'][0]).toContain('Expires=Thu, 01 Jan 1970');
  });

  it('refuses a session cookie that was not signed by the API', async () => {
    await http()
      .get('/search')
      .set('Cookie', `scriniarius_session=${Date.now() + 60_000}.forged`)
      .expect(401);
  });

  it('answers 403 to a page at another address, with or without the cookie, and lets the page, the API itself and curl through to the session check', async () => {
    await http()
      .get('/search')
      .set('Origin', 'http://evil.example')
      .expect(403);
    await http()
      .get('/search')
      .set('Origin', 'http://evil.example')
      .set('Cookie', session)
      .expect(403);
    await http()
      .post('/auth/login')
      .set('Origin', 'http://localhost:5174')
      .send({ password: PASSWORD })
      .expect(403);

    await http().get('/search').set('Origin', PAGE).expect(401);
    await http()
      .get('/search')
      .set('Origin', PAGE)
      .set('Cookie', session)
      .expect(200);
    // The API's own address is the one the request was sent to, as /docs sends it, in https too behind a proxy that ends TLS
    for (const scheme of ['http', 'https'])
      await http()
        .get('/search')
        .set('Host', 'api.example:3000')
        .set('Origin', `${scheme}://api.example:3000`)
        .set('Cookie', session)
        .expect(200);
    await http()
      .get('/search')
      .set('Host', 'api.example:3000')
      .set('Origin', 'https://other.example:3000')
      .set('Cookie', session)
      .expect(403);
    await http().get('/search').set('Cookie', session).expect(200);
  });

  it('answers 400 to a sign-in without a password', async () => {
    await http().post('/auth/login').send({}).expect(400);
  });

  // Last, since it locks the login for a minute for the address all tests here share
  it('refuses a wrong password with 401 and no cookie, and answers 429 after five within a minute, even to the right one', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await http()
        .post('/auth/login')
        .send({ password: 'lighthouse' })
        .expect(401);
      expect(res.headers['set-cookie']).toBeUndefined();
    }
    await http().post('/auth/login').send({ password: PASSWORD }).expect(429);
  });
});

describe('Startup', () => {
  it('stops when no password is set', () => {
    delete Bun.env.SCRINIARIUS_PASSWORD;
    try {
      expect(
        Test.createTestingModule({ imports: [AppModule] })
          .overrideProvider(Client)
          .useValue({})
          .compile(),
      ).rejects.toThrow('SCRINIARIUS_PASSWORD');
    } finally {
      Bun.env.SCRINIARIUS_PASSWORD = PASSWORD;
    }
  });
});
