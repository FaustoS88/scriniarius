export interface BillReviewEvidence {
  documentId: string;
  title: string;
  page: number;
  quote: string;
  sha256?: string;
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

// The evidence link names the file version it was read from; the API refuses another one.
export function withFileVersion(url: string, sha256?: string): string {
  if (!sha256) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}sha256=${encodeURIComponent(sha256)}`;
}
