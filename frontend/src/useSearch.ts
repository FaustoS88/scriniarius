import { useState, useEffect } from 'react';
import { API_URL, errorMessage } from './api';

// One OpenSearch hit as the backend returns it
export interface SearchHit {
  _id: string;
  _source: {
    title?: string;
    body?: string;
    attachment?: { content?: string; content_type?: string };
    // Set by the API when the document came with a file
    original?: { name: string; size: number; sha256: string };
  };
  highlight?: Record<string, string[]>;
}

// Searches `delay` ms after the query stops changing; a newer query aborts the older request
export function useSearch(query: string, delay = 300) {
  const [results, setResults] = useState<SearchHit[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The query that results and error answer
  const [searched, setSearched] = useState('');

  // An emptied query drops the last answer while rendering, as React advises, instead of in the effect
  if (!query && searched) {
    setResults([]);
    setError(null);
    setSearched('');
  }

  useEffect(() => {
    if (!query) return;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`${API_URL}/search?q=${encodeURIComponent(query)}`, {
        signal: controller.signal,
      })
        .then(async res => {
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
          if (!controller.signal.aborted) setSearched(query);
        });
    }, delay);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, delay]);

  // Worked out while rendering, not set in the effect, so the render that brings a new query already says loading
  const loading = query !== '' && query !== searched;
  return { results, error, loading };
}
