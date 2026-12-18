export interface BillReviewEvidence {
  documentId: string;
  title: string;
  page: number;
  quote: string;
}

export interface BillReviewItem {
  id: string;
  text: string;
  evidence: BillReviewEvidence[];
}

export interface BillReviewReport {
  todo: BillReviewItem[];
  changed: BillReviewItem[];
  doesNotAddUp: BillReviewItem[];
}
