import {
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  ParseIntPipe,
  Post,
  Query,
  UnsupportedMediaTypeException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiInternalServerErrorResponse,
  ApiOkResponse,
  ApiPayloadTooLargeResponse,
  ApiQuery,
  ApiTooManyRequestsResponse,
  ApiForbiddenResponse,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import { IndexDocumentDto } from './dto/index-document.dto';
import { fileType } from './ocr.service';
import { SearchService, type Upload } from './search.service';

// A file of this size is taken; one byte more and multer cuts it, and Nest answers 413
const MAX_FILE_BYTES = 50 * 1024 * 1024;
// Text fields get the same 100 KB as a JSON body, and at most 20 of them
const FIELD_LIMITS = { fieldSize: 100 * 1024, fields: 20 };

@Controller('search')
@ApiUnauthorizedResponse({ description: 'No valid session: sign in first' })
@ApiForbiddenResponse({ description: 'Sent from a page at another address' })
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get()
  @ApiQuery({
    name: 'q',
    required: false,
    type: String,
    description: 'All of these words, in any field; empty lists every document',
  })
  @ApiQuery({ name: 'from', required: false, type: 'integer', default: 0 })
  @ApiQuery({
    name: 'size',
    required: false,
    type: 'integer',
    default: 50,
    description: 'Up to 100; more gives 100',
  })
  @ApiOkResponse({
    description: 'The hits, with the matched words in <em> in `highlight`',
  })
  @ApiBadRequestResponse({
    description:
      'Paging that is not a number, or a request OpenSearch refuses, with its reason',
  })
  @ApiTooManyRequestsResponse({ description: 'OpenSearch is busy, try again' })
  @ApiInternalServerErrorResponse({ description: 'OpenSearch failed' })
  search(
    @Query('q') q = '',
    @Query('from', new DefaultValuePipe(0), ParseIntPipe) from: number,
    @Query('size', new DefaultValuePipe(50), ParseIntPipe) size: number,
  ): Promise<any[]> {
    return this.searchService.search(q, from, size);
  }

  // A file comes as multipart, in a `file` part with the other fields beside it; a document without a file can also come as JSON
  @Post('index')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_FILE_BYTES, ...FIELD_LIMITS },
      // Browsers and curl send the file's name as UTF-8; multer reads it as latin1 unless told
      defParamCharset: 'utf8',
    }),
  )
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({ type: IndexDocumentDto })
  @ApiCreatedResponse({
    description: 'The id the document was indexed with',
    schema: { example: { indexed: 'harbour' } },
  })
  @ApiBadRequestResponse({
    description: 'A field that is not valid, or one the API does not know',
  })
  @ApiPayloadTooLargeResponse({
    description: 'A file over 50 MiB, or a JSON body over 100 KB',
  })
  @ApiUnsupportedMediaTypeResponse({
    description: 'A file that is not a PDF, JPEG or PNG',
  })
  @ApiTooManyRequestsResponse({ description: 'OpenSearch is busy, try again' })
  @ApiInternalServerErrorResponse({ description: 'OpenSearch failed' })
  indexDoc(
    @Body() doc: IndexDocumentDto,
    @UploadedFile() file?: Upload,
  ): Promise<{ indexed: string }> {
    // Told from the file's first bytes, not from its name or the type the client declares
    if (file && !fileType(file.buffer))
      throw new UnsupportedMediaTypeException(
        'Only PDF, JPEG and PNG files can be indexed',
      );
    return this.searchService.index(doc, file);
  }

  @Delete('index')
  @ApiOkResponse({ description: 'The index and every stored file are gone' })
  @ApiTooManyRequestsResponse({ description: 'OpenSearch is busy, try again' })
  @ApiInternalServerErrorResponse({
    description: 'OpenSearch failed, also when there is no index to drop',
  })
  deleteIndex(): Promise<any> {
    return this.searchService.deleteIndex();
  }
}
