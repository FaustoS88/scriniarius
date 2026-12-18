import {
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTooManyRequestsResponse,
  ApiForbiddenResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { createReadStream } from 'node:fs';
import { SearchService } from './search.service';

// The name in ASCII for older clients and in full as UTF-8 (RFC 6266)
function disposition(type: 'inline' | 'attachment', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const utf8 = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

@Controller('documents')
@ApiUnauthorizedResponse({ description: 'No valid session: sign in first' })
@ApiForbiddenResponse({ description: 'Sent from a page at another address' })
export class DocumentsController {
  constructor(private readonly searchService: SearchService) {}

  // A PDF opens in the browser; anything else downloads, so an uploaded HTML page never runs from the API's address
  @Get(':id/file')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOkResponse({
    description:
      'The uploaded file under its original name: a PDF inline, anything else as an attachment',
  })
  @ApiNotFoundResponse({
    description: 'No such document, or one without a stored file',
  })
  @ApiConflictResponse({
    description: 'The file is not the one the evidence link was built from',
  })
  @ApiQuery({
    name: 'sha256',
    required: false,
    type: String,
    description: 'The SHA-256 of the file the link was built from',
  })
  @ApiTooManyRequestsResponse({ description: 'OpenSearch is busy, try again' })
  @ApiInternalServerErrorResponse({ description: 'OpenSearch failed' })
  async file(
    @Param('id') id: string,
    @Query('sha256') sha256?: string,
  ): Promise<StreamableFile> {
    const { name, path } = await this.searchService.original(id, sha256);
    const file = Bun.file(path);
    const pdf = (await file.slice(0, 5).text()) === '%PDF-';
    return new StreamableFile(createReadStream(path), {
      type: pdf ? 'application/pdf' : 'application/octet-stream',
      disposition: disposition(pdf ? 'inline' : 'attachment', name),
      length: file.size,
    });
  }

  // The copy the page shows in the viewer: the uploaded PDF, or one carrying the text Tesseract read
  @Get(':id/view')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOkResponse({ description: 'The document as a PDF for the viewer' })
  @ApiNotFoundResponse({
    description: 'No such document, or one without a copy for the viewer',
  })
  @ApiConflictResponse({
    description: 'The file is not the one the evidence link was built from',
  })
  @ApiQuery({
    name: 'sha256',
    required: false,
    type: String,
    description: 'The SHA-256 of the file the link was built from',
  })
  @ApiTooManyRequestsResponse({ description: 'OpenSearch is busy, try again' })
  @ApiInternalServerErrorResponse({ description: 'OpenSearch failed' })
  async view(
    @Param('id') id: string,
    @Query('sha256') sha256?: string,
  ): Promise<StreamableFile> {
    const { path } = await this.searchService.view(id, sha256);
    const file = Bun.file(path);
    return new StreamableFile(createReadStream(path), {
      type: 'application/pdf',
      disposition: 'inline',
      length: file.size,
    });
  }

  @Delete(':id')
  @ApiOkResponse({
    description: 'The document and its file are gone',
    schema: { example: { deleted: 'harbour' } },
  })
  @ApiNotFoundResponse({ description: 'No such document' })
  @ApiTooManyRequestsResponse({ description: 'OpenSearch is busy, try again' })
  @ApiInternalServerErrorResponse({ description: 'OpenSearch failed' })
  deleteDocument(@Param('id') id: string): Promise<{ deleted: string }> {
    return this.searchService.deleteDocument(id);
  }
}
