import { Module, ValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { BillReviewController } from './bill-review.controller';
import { BillReviewService } from './bill-review.service';
import { DocumentsController } from './documents.controller';
import { FilesService } from './files.service';
import { OcrService } from './ocr.service';
import { openSearchClient, OpenSearchErrorFilter } from './opensearch.client';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

@Module({
  controllers: [
    AuthController,
    SearchController,
    DocumentsController,
    BillReviewController,
  ],
  providers: [
    AuthService,
    { provide: APP_GUARD, useClass: AuthGuard },
    openSearchClient,
    SearchService,
    BillReviewService,
    FilesService,
    OcrService,
    { provide: APP_FILTER, useClass: OpenSearchErrorFilter },
    // Reject requests with properties the DTO does not declare; set here, not in main.ts, so tests built from this module get it too
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    },
  ],
})
export class AppModule {}
