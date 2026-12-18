import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  OpenAPIObject,
  ParameterObject,
  RequestBodyObject,
  SchemaObject,
} from '@nestjs/swagger';
import { Client } from '@opensearch-project/opensearch';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './app.module';
import { setupOpenApi } from './openapi';

// The document as /docs-json serves it, built from the real module
describe('OpenAPI', () => {
  let app: INestApplication<App>;
  let doc: OpenAPIObject;

  beforeAll(async () => {
    Bun.env.SCRINIARIUS_PASSWORD = 'test-password';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Client)
      .useValue({})
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    setupOpenApi(app);
    await app.init();
    const res = await request(app.getHttpServer()).get('/docs-json');
    doc = res.body as OpenAPIObject;
  });

  afterAll(() => app.close());

  it('serves the page at /docs', async () => {
    const res = await request(app.getHttpServer()).get('/docs').expect(200);
    expect(res.text).toContain('swagger-ui');
  });

  it('describes the sign-in routes, the document routes and the bill review, and nothing else', () => {
    expect(
      Object.entries(doc.paths).map(
        ([path, ops]) => `${Object.keys(ops).sort().join(',')} ${path}`,
      ),
    ).toEqual([
      'post /auth/login',
      'post /auth/logout',
      'get /search',
      'delete,post /search/index',
      'get /documents/{id}/file',
      'get /documents/{id}/view',
      'delete /documents/{id}',
      'get /bill-review',
    ]);
  });

  it('gives the words and the paging of a search as optional query parameters', () => {
    const params = doc.paths['/search'].get!.parameters as ParameterObject[];
    expect(
      Object.fromEntries(
        params.map((p) => [
          p.name,
          [p.in, p.required, (p.schema as SchemaObject).type],
        ]),
      ),
    ).toEqual({
      q: ['query', false, 'string'],
      from: ['query', false, 'integer'],
      size: ['query', false, 'integer'],
    });
  });

  it('gives the document file and viewer routes the optional hash of an evidence file', () => {
    for (const path of ['/documents/{id}/file', '/documents/{id}/view']) {
      const params = (
        doc.paths[path].get!.parameters as ParameterObject[]
      ).filter((p) => p.in === 'query');
      expect(
        params.map((p) => [
          p.name,
          p.required,
          (p.schema as SchemaObject).type,
        ]),
      ).toEqual([['sha256', false, 'string']]);
    }
  });

  it('takes a file beside the fields and one part per tag as multipart, and the fields alone as JSON', () => {
    const { content } = doc.paths['/search/index'].post!
      .requestBody as RequestBodyObject;
    const dto = doc.components!.schemas!.IndexDocumentDto as SchemaObject;
    const fields = Object.keys(dto.properties!);
    const multipart = content['multipart/form-data'].schema as SchemaObject;
    expect(multipart.properties!.file).toEqual({
      type: 'string',
      format: 'binary',
    });
    expect(Object.keys(multipart.properties!)).toEqual(['file', ...fields]);
    // Without it Swagger UI sends the tags as one part, "sea,harbour"
    expect(content['multipart/form-data'].encoding).toEqual({
      tags: { style: 'form', explode: true },
    });
    expect(fields).toEqual(['id', 'title', 'body', 'tags', 'published']);
    expect(content['application/json'].schema).toEqual({
      $ref: '#/components/schemas/IndexDocumentDto',
    });
  });

  it('lists every answer of each route', () => {
    const answers = (op?: { responses: object }) => Object.keys(op!.responses);
    expect(answers(doc.paths['/auth/login'].post)).toEqual([
      '204',
      '400',
      '401',
      '403',
      '429',
    ]);
    expect(answers(doc.paths['/auth/logout'].post)).toEqual(['204', '403']);
    expect(answers(doc.paths['/search'].get)).toEqual([
      '200',
      '400',
      '401',
      '403',
      '429',
      '500',
    ]);
    expect(answers(doc.paths['/search/index'].post)).toEqual([
      '201',
      '400',
      '401',
      '403',
      '413',
      '415',
      '429',
      '500',
    ]);
    expect(answers(doc.paths['/search/index'].delete)).toEqual([
      '200',
      '401',
      '403',
      '429',
      '500',
    ]);
    expect(answers(doc.paths['/documents/{id}/file'].get)).toEqual([
      '200',
      '401',
      '403',
      '404',
      '409',
      '429',
      '500',
    ]);
    expect(answers(doc.paths['/documents/{id}/view'].get)).toEqual([
      '200',
      '401',
      '403',
      '404',
      '409',
      '429',
      '500',
    ]);
    expect(answers(doc.paths['/documents/{id}'].delete)).toEqual([
      '200',
      '401',
      '403',
      '404',
      '429',
      '500',
    ]);
    expect(answers(doc.paths['/bill-review'].get)).toEqual([
      '200',
      '401',
      '403',
      '429',
      '500',
    ]);
  });
});
