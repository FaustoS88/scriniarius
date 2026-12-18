import { useEffect, useState, type MouseEvent } from 'react';
import { API_URL, apiFetch, errorMessage } from '../api';
import {
  withFileVersion,
  type BillReviewEvidence,
  type BillReviewItem,
  type BillReviewReport,
} from '../billReview';

function evidenceUrl(evidence: BillReviewEvidence): string {
  return withFileVersion(
    `${API_URL}/documents/${encodeURIComponent(evidence.documentId)}/file`,
    evidence.sha256,
  );
}

function BillReviewGroup({
  title,
  items,
  onOpen,
}: {
  title: string;
  items: BillReviewItem[];
  onOpen: (
    event: MouseEvent<HTMLAnchorElement>,
    evidence: BillReviewEvidence,
  ) => void;
}) {
  if (items.length === 0) return null;
  return (
    <section className="bill-review-group">
      <h3>{title}</h3>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <p>{item.text}</p>
            <p className="bill-review-evidence">
              {item.evidence.map((evidence, index) => (
                <a
                  key={index}
                  href={evidenceUrl(evidence)}
                  target="_blank"
                  aria-label={`${evidence.title}, page ${evidence.page}: ${evidence.quote}`}
                  onClick={(event) => onOpen(event, evidence)}
                >
                  {evidence.title} · page {evidence.page} · {evidence.quote}
                </a>
              ))}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function BillReviewPanel({
  session,
  version,
  onSignedOut,
  onOpen,
}: {
  session: number;
  version: number;
  onSignedOut: () => void;
  onOpen: (
    event: MouseEvent<HTMLAnchorElement>,
    evidence: BillReviewEvidence,
  ) => void;
}) {
  const [report, setReport] = useState<BillReviewReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answered, setAnswered] = useState<string | null>(null);
  const asked = `${session}:${version}`;
  const loading = answered !== asked;

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    apiFetch('/bill-review', { signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) {
          onSignedOut();
          return null;
        }
        if (!response.ok) throw new Error(await errorMessage(response));
        return (await response.json()) as BillReviewReport;
      })
      .then((answer) => {
        if (cancelled) return;
        if (answer) {
          setReport(answer);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setReport(null);
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setAnswered(asked);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [asked, onSignedOut]);

  const empty =
    report !== null &&
    report.todo.length === 0 &&
    report.changed.length === 0 &&
    report.doesNotAddUp.length === 0;

  return (
    <section className="bill-review" aria-label="Bill review">
      <h2>Bill review</h2>
      {loading && <p className="status">Reading your bills…</p>}
      {!loading && error && (
        <p className="status error" role="alert">
          {error}
        </p>
      )}
      {!loading && empty && <p className="status">No checks on these bills yet.</p>}
      {!loading && report && (
        <>
          <BillReviewGroup title="To do" items={report.todo} onOpen={onOpen} />
          <BillReviewGroup title="Changed" items={report.changed} onOpen={onOpen} />
          <BillReviewGroup
            title="Does not add up"
            items={report.doesNotAddUp}
            onOpen={onOpen}
          />
        </>
      )}
    </section>
  );
}
