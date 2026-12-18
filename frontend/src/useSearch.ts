import { useState, useEffect } from 'react';
import { apiFetch, errorMessage } from './api';
import type { BillReading } from './bill';

// One OpenSearch hit as the backend returns it
export interface SearchHit {
  _id: string;
  _source: {
    title?: string;
    body?: string;
    attachment?: { content?: string; content_type?: string };
    // Set by the API when the document came with a file
    original?: { name: string; size: number; sha256: string };
    // Set by the API when it made a copy with the text Tesseract read
    view?: { sha256: string };
    // Values read from a bill, with the arithmetic checks that confirmed them
    bill?: BillReading;
  };
  highlight?: Record<string, string[]>;
}

// Searches `delay` ms after the query stops changing; a newer query aborts the older request. A new `session` searches again,
// and a 401 calls `onSignedOut` with no results
export function useSearch(query: string, session: number, onSignedOut: () => void, delay = 300) {
  const [results, setResults] = useState<SearchHit[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The session and query that results and error answer, so after signing in the same query says loading until it is answered again
  const [searched, setSearched] = useState('');
  // The query the displayed results answer, which stays the old one while a new query is waiting
  const [answeredQuery, setAnsweredQuery] = useState('');
  const asked = `${session} ${query}`;

  // An emptied query drops the last answer while rendering, as React advises, instead of in the effect
  if (!query && searched) {
    setResults([]);
    setError(null);
    setSearched('');
    setAnsweredQuery('');
  }

  useEffect(() => {
    if (!query) return;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      apiFetch(`/search?q=${encodeURIComponent(query)}`, {
        signal: controller.signal,
      })
        .then(async res => {
          if (res.status === 401) {
            onSignedOut();
            return [];
          }
          if (!res.ok) throw new Error(await errorMessage(res));
          return res.json() as Promise<SearchHit[]>;
        })
        .then(data => {
          setResults(data);
          setError(null);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          setResults([]);
          setError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setSearched(asked);
            setAnsweredQuery(query);
          }
        });
    }, delay);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, asked, onSignedOut, delay]);

  // Worked out while rendering, not set in the effect, so the render that brings a new query already says loading
  const loading = query !== '' && asked !== searched;
  return { results, error, loading, answeredQuery };
}
