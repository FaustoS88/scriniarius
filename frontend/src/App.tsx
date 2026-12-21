import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useState,
  type MouseEvent,
} from 'react';
import './App.css';
import { API_URL, apiFetch, errorMessage } from './api';
import { useSearch, type SearchHit } from './useSearch';
import { searchTerms } from './terms';
import { PdfUploader } from './components/PdfUploader';
import { SignIn } from './components/SignIn';
import ViewerBoundary from './components/ViewerBoundary';
import { BillFields } from './components/BillFields';
import { BillReviewPanel } from './components/BillReviewPanel';
import type { BillField } from './bill';
import { withFileVersion, type BillReviewEvidence } from './billReview';

// PDF.js and its styles are downloaded only when a result opens
const Viewer = lazy(() => import('./components/Viewer'));

// Renders OpenSearch's <em> highlight tags as <mark> and everything else as plain text, never as HTML
function Snippet({ text }: { text: string }) {
  const parts = text.split(/<\/?em>/);
  return <>{parts.map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}</>;
}

function snippetOf(hit: SearchHit): string | undefined {
  const h = hit.highlight;
  const fragment = h?.['attachment.content']?.[0] ?? h?.body?.[0];
  if (fragment) return fragment;
  const text = hit._source.attachment?.content ?? hit._source.body;
  return text?.trim().slice(0, 160);
}

const TYPE_LABELS: Record<string, string> = { 'application/pdf': 'PDF', 'image/jpeg': 'JPEG', 'image/png': 'PNG' };

function fileType(hit: SearchHit): string {
  const type = hit._source.attachment?.content_type?.split(';')[0];
  if (!type) return 'note';
  return TYPE_LABELS[type] ?? type;
}

// An id that is exactly . or .. cannot be reached in a URL path, so its document gets no link
function fileUrl(hit: SearchHit): string | undefined {
  if (!hit._source.original || hit._id === '.' || hit._id === '..') return undefined;
  return `${API_URL}/documents/${encodeURIComponent(hit._id)}/file`;
}

function isPdf(hit: SearchHit): boolean {
  return hit._source.attachment?.content_type?.split(';')[0] === 'application/pdf';
}

interface Viewing {
  title: string;
  path: string;
  original: string;
  terms: string[];
  entireWord: boolean;
  page?: number;
}

function App() {
  // A ?q= in the URL opens the page on that search
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get('q') ?? '');
  // Set when the API answers 401 or after signing out; each sign-in bumps the session, so the search runs again
  const [signedOut, setSignedOut] = useState(false);
  const [session, setSession] = useState(0);
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const [showBillReview, setShowBillReview] = useState(
    () => new URLSearchParams(window.location.search).get('review') === '1',
  );
  const [billReviewVersion, setBillReviewVersion] = useState(0);
  // An expired session keeps the review open, so signing in again lands on it; signing out closes it
  const onSignedOut = useCallback(() => {
    setSignedOut(true);
    setViewing(null);
  }, []);
  const closeViewer = useCallback(() => setViewing(null), []);
  const { results, error, loading, answeredQuery } = useSearch(query, session, onSignedOut);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  // The review has an address, so a reload lands on it again.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (showBillReview) url.searchParams.set('review', '1');
    else url.searchParams.delete('review');
    const next = `${url.pathname}${url.search}${url.hash}`;
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`)
      window.history.replaceState(null, '', next);
  }, [showBillReview]);

  // A plain click opens the viewer; a modifier or a middle click still opens the file in a new tab
  const openViewer = (event: MouseEvent<HTMLAnchorElement>, hit: SearchHit, url: string) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const hasView = Boolean(hit._source.view);
    if (!hasView && !isPdf(hit)) return;
    event.preventDefault();
    const id = encodeURIComponent(hit._id);
    setViewing({
      title: hit._source.title ?? 'Untitled',
      path: `/documents/${id}/${hasView ? 'view' : 'file'}`,
      original: url,
      ...searchTerms(answeredQuery),
    });
  };

  // A bill value opens the viewer on its page, with the value itself highlighted
  const openBillField = (
    event: MouseEvent<HTMLAnchorElement>,
    hit: SearchHit,
    field: BillField,
  ) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const url = fileUrl(hit);
    if (!url) return;
    const hasView = Boolean(hit._source.view);
    if (!hasView && !isPdf(hit)) return;
    event.preventDefault();
    const id = encodeURIComponent(hit._id);
    const sha256 = hit._source.original?.sha256;
    setViewing({
      title: hit._source.title ?? 'Untitled',
      path: withFileVersion(
        `/documents/${id}/${hasView ? 'view' : 'file'}`,
        sha256,
      ),
      original: withFileVersion(url, sha256),
      terms: [field.raw],
      entireWord: false,
      page: field.page,
    });
  };

  // The bill review drops onto a page and keeps the value it highlights in the viewer
  const openBillReviewEvidence = (
    event: MouseEvent<HTMLAnchorElement>,
    evidence: BillReviewEvidence,
  ) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const id = encodeURIComponent(evidence.documentId);
    const path = withFileVersion(
      `/documents/${id}/file`,
      evidence.sha256,
    );
    setViewing({
      title: evidence.title,
      path,
      original: `${API_URL}${path}`,
      terms: [evidence.quote],
      entireWord: false,
      page: evidence.page,
    });
  };

  const signIn = () => {
    setSignedOut(false);
    setSignOutError(null);
    setSession(s => s + 1);
  };
  // A failed sign-out keeps the session and says why, so the button can be pressed again
  const signOut = async () => {
    try {
      const res = await apiFetch('/auth/logout', { method: 'POST' });
      if (!res.ok) throw new Error(await errorMessage(res));
      setSignOutError(null);
      onSignedOut();
      setShowBillReview(false);
    } catch (err: unknown) {
      setSignOutError(`Sign out failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <main className="page">
      <header>
        <h1>scriniarius</h1>
        <p className="tagline">Upload PDFs and photos, then search their text.</p>
        {!signedOut && (
          <button className="sign-out" onClick={signOut}>
            Sign out
          </button>
        )}
        {!signedOut && signOutError && (
          <p className="status error" role="alert">
            {signOutError}
          </p>
        )}
      </header>

      {signedOut ? (
        <SignIn onSignedIn={signIn} />
      ) : (
        <>
          <PdfUploader
            onSignedOut={onSignedOut}
            onIndexed={() => {
              setShowBillReview(true);
              setBillReviewVersion((version) => version + 1);
            }}
          />

          {!showBillReview && (
            <button
              type="button"
              className="bill-review-open"
              onClick={() => {
                setShowBillReview(true);
                setBillReviewVersion((version) => version + 1);
              }}
            >
              Bill review
            </button>
          )}

          {showBillReview && (
            <BillReviewPanel
              session={session}
              version={billReviewVersion}
              onSignedOut={onSignedOut}
              onOpen={openBillReviewEvidence}
            />
          )}

          <input
            className="search"
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search the text of your PDFs"
            aria-label="Search"
          />

          <p className="status" role="status">
            {loading ? 'Searching…' : query && !error && results.length === 0 ? 'No matches.' : ''}
          </p>
          {error && (
            <p className="status error" role="alert">
              {error}
            </p>
          )}

          <ul className="results">
            {results.map(hit => {
              const snippet = snippetOf(hit);
              const title = hit._source.title ?? 'Untitled';
              const url = fileUrl(hit);
              return (
                <li key={hit._id} className="result">
                  <div className="result-head">
                    {url ? (
                      <a
                        className="title"
                        href={url}
                        target="_blank"
                        onClick={e => openViewer(e, hit, url)}
                      >
                        {title}
                      </a>
                    ) : (
                      <span className="title">{title}</span>
                    )}
                    <span className="type">{fileType(hit)}</span>
                  </div>
                  {snippet && (
                    <p className="snippet">
                      <Snippet text={snippet} />
                    </p>
                  )}
                  <BillFields
                    bill={hit._source.bill}
                    url={
                      url
                        ? withFileVersion(url, hit._source.original?.sha256)
                        : undefined
                    }
                    onOpen={(event, field) => openBillField(event, hit, field)}
                  />
                </li>
              );
            })}
          </ul>
        </>
      )}

      {viewing && (
        <ViewerBoundary onClose={closeViewer} original={viewing.original}>
          <Suspense fallback={<p className="viewer-message">Opening…</p>}>
            <Viewer
              title={viewing.title}
              path={viewing.path}
              original={viewing.original}
              terms={viewing.terms}
              entireWord={viewing.entireWord}
              initialPage={viewing.page}
              onClose={closeViewer}
              onSignedOut={onSignedOut}
            />
          </Suspense>
        </ViewerBoundary>
      )}
    </main>
  );
}

export default App;
