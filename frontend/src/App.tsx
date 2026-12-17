import { useCallback, useState } from 'react';
import './App.css';
import { API_URL, apiFetch, errorMessage } from './api';
import { useSearch, type SearchHit } from './useSearch';
import { PdfUploader } from './components/PdfUploader';
import { SignIn } from './components/SignIn';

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

function App() {
  // A ?q= in the URL opens the page on that search
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get('q') ?? '');
  // Set when the API answers 401 or after signing out; each sign-in bumps the session, so the search runs again
  const [signedOut, setSignedOut] = useState(false);
  const [session, setSession] = useState(0);
  const onSignedOut = useCallback(() => setSignedOut(true), []);
  const { results, error, loading } = useSearch(query, session, onSignedOut);
  const [signOutError, setSignOutError] = useState<string | null>(null);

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
      setSignedOut(true);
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
          <PdfUploader onSignedOut={onSignedOut} />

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
                      <a className="title" href={url} target="_blank">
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
                </li>
              );
            })}
          </ul>
        </>
      )}
    </main>
  );
}

export default App;
