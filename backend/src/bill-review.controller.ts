import { Controller, Get } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiOkResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { BillReviewService } from './bill-review.service';

@Controller('bill-review')
@ApiUnauthorizedResponse({ description: 'No valid session: sign in first' })
@ApiForbiddenResponse({ description: 'Sent from a page at another address' })
export class BillReviewController {
  constructor(private readonly billReview: BillReviewService) {}

  @Get()
  @ApiOkResponse({
    description:
      'The confirmed bill values grouped as todo, changed and doesNotAddUp, each item with the pages and text that support it',
  })
  @ApiTooManyRequestsResponse({ description: 'OpenSearch is busy, try again' })
  @ApiInternalServerErrorResponse({ description: 'OpenSearch failed' })
  overview(): Promise<unknown> {
    return this.billReview.overview();
  }
}
