import { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  RequestBodyObject,
  SchemaObject,
  SwaggerModule,
} from '@nestjs/swagger';

// The OpenAPI document, at /docs to try the routes and /docs-json as JSON
export function setupOpenApi(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('scriniarius')
    .setDescription('Full-text search over PDFs and notes, on OpenSearch')
    .build();
  const document = SwaggerModule.createDocument(app, config);

  // The decorators give every content type the same body: multipart gets the fields with the file beside them, and one part for each tag
  const body = document.paths['/search/index'].post!
    .requestBody as RequestBodyObject;
  const dto = document.components!.schemas!.IndexDocumentDto as SchemaObject;
  body.content['multipart/form-data'] = {
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        ...dto.properties,
      },
    },
    encoding: { tags: { style: 'form', explode: true } },
  };

  SwaggerModule.setup('docs', app, document);
}
