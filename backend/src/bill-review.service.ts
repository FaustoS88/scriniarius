import { Injectable } from '@nestjs/common';
import { buildBillReview, type BillReviewReport } from './bill-review';
import { SearchService } from './search.service';

@Injectable()
export class BillReviewService {
  constructor(private readonly search: SearchService) {}

  async overview(): Promise<BillReviewReport> {
    return buildBillReview(await this.search.billDocuments());
  }
}
