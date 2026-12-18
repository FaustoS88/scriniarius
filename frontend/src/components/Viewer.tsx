import { useEffect, useId, useRef, useState } from 'react';
import {
  GlobalWorkerOptions,
  getDocument,
  type PDFDocumentLoadingTask,
} from 'pdfjs-dist';
import {
  EventBus,
  FindState,
  PDFFindController,
  PDFLinkService,
  PDFViewer,
} from 'pdfjs-dist/web/pdf_viewer.mjs';
import PdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker';
import 'pdfjs-dist/web/pdf_viewer.css';
import { apiFetch, errorMessage } from '../api';

type Matches = { current: number; total: number };

export interface ViewerProps {
  title: string;
  // The API route of the PDF to show: the copy for the viewer, or the uploaded PDF itself
  path: string;
  // The link to the uploaded file
  original: string;
  terms: string[];
  entireWord: boolean;
  initialPage?: number;
  onClose: () => void;
  onSignedOut: () => void;
}

export default function Viewer({
  title,
  path,
  original,
  terms,
  entireWord,
  initialPage,
  onClose,
  onSignedOut,
}: ViewerProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const findRef = useRef<((previous: boolean) => void) | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [error, setError] = useState('');
  const [matches, setMatches] = useState<Matches>({ current: 0, total: 0 });
  const [findState, setFindState] = useState<number | null>(null);

  // The dialog takes the focus and gives it back on closing; Esc closes it
  useEffect(() => {
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const dialog = dialogRef.current;
    const siblings = dialog?.parentElement
      ? [...dialog.parentElement.children].filter((el) => el !== dialog)
      : [];
    siblings.forEach((el) => el.setAttribute('inert', ''));
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key !== 'Tab' || !dialog) return;
      const focusable = [
        ...dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      siblings.forEach((el) => el.removeAttribute('inert'));
      previous?.focus();
    };
  }, [onClose]);

  // The page behind the dialog stays still while it is open
  useEffect(() => {
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    let loadingTask: PDFDocumentLoadingTask | undefined;
    let viewer: PDFViewer | undefined;
    let worker: Worker | undefined;

    const open = async () => {
      try {
        const response = await apiFetch(path, { signal: controller.signal });
        if (response.status === 401) {
          onSignedOut();
          return;
        }
        if (!response.ok) throw new Error(await errorMessage(response));
        const data = await response.arrayBuffer();
        if (cancelled) return;
        const container = containerRef.current;
        const pages = viewerRef.current;
        if (!container || !pages) return;

        const eventBus = new EventBus();
        const linkService = new PDFLinkService({ eventBus });
        const findController = new PDFFindController({ eventBus, linkService });
        viewer = new PDFViewer({
          container,
          viewer: pages,
          eventBus,
          linkService,
          findController,
        });
        linkService.setViewer(viewer);

        eventBus.on('pagesinit', () => {
          if (cancelled) return;
          viewer!.currentScaleValue = 'page-width';
          if (initialPage) viewer!.currentPageNumber = initialPage;
          setStatus('ready');
          eventBus.dispatch('find', {
            type: '',
            query: terms,
            caseSensitive: false,
            entireWord,
            highlightAll: true,
            matchDiacritics: false,
            findPrevious: false,
          });
        });
        eventBus.on(
          'updatefindmatchescount',
          ({ matchesCount }: { matchesCount: Matches }) => {
            if (!cancelled) setMatches(matchesCount);
          },
        );
        eventBus.on(
          'updatefindcontrolstate',
          ({
            state,
            matchesCount,
          }: {
            state: number;
            matchesCount: Matches;
          }) => {
            if (cancelled) return;
            setFindState(state);
            setMatches(matchesCount);
          },
        );
        findRef.current = (previous) => {
          eventBus.dispatch('find', {
            type: 'again',
            query: terms,
            caseSensitive: false,
            entireWord,
            highlightAll: true,
            matchDiacritics: false,
            findPrevious: previous,
          });
        };

        worker = new PdfWorker();
        GlobalWorkerOptions.workerPort = worker;
        loadingTask = getDocument({
          data,
          cMapUrl: '/pdfjs/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/pdfjs/standard_fonts/',
          wasmUrl: '/pdfjs/wasm/',
        });
        const pdfDocument = await loadingTask.promise;
        if (cancelled) return;
        viewer.setDocument(pdfDocument);
        linkService.setDocument(pdfDocument, null);
      } catch (error: unknown) {
        if (cancelled) return;
        setError(
          `Could not open the document: ${error instanceof Error ? error.message : String(error)}`,
        );
        setStatus('error');
        worker?.terminate();
        if (GlobalWorkerOptions.workerPort === worker)
          GlobalWorkerOptions.workerPort = null;
        worker = undefined;
      }
    };
    void open();

    return () => {
      cancelled = true;
      controller.abort();
      findRef.current = null;
      viewer?.setDocument(null);
      viewer?.cleanup();
      const task = loadingTask;
      const pdfWorker = worker;
      if (GlobalWorkerOptions.workerPort === pdfWorker)
        GlobalWorkerOptions.workerPort = null;
      void (task ? task.destroy() : Promise.resolve())
        .catch(() => {})
        .finally(() => pdfWorker?.terminate());
    };
  }, [path, terms, entireWord, initialPage, onSignedOut]);

  const noMatches =
    findState === FindState.NOT_FOUND ||
    (findState === FindState.FOUND && matches.total === 0);

  return (
    <div
      className="viewer"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      ref={dialogRef}
    >
      <header className="viewer-bar">
        <h2 id={titleId}>{title}</h2>
        <div className="viewer-controls">
          <button
            type="button"
            onClick={() => findRef.current?.(true)}
            disabled={matches.total === 0}
          >
            Previous
          </button>
          <span className="viewer-count" aria-live="polite">
            {matches.current} of {matches.total}
          </span>
          <button
            type="button"
            onClick={() => findRef.current?.(false)}
            disabled={matches.total === 0}
          >
            Next
          </button>
          <a href={original} target="_blank" rel="noreferrer">
            Open original
          </a>
          <button
            type="button"
            ref={closeRef}
            onClick={onClose}
            className="viewer-close"
          >
            Close
          </button>
        </div>
      </header>

      {status === 'loading' && (
        <p className="viewer-message" role="status">
          Opening…
        </p>
      )}
      {status === 'error' && (
        <p className="viewer-message viewer-error" role="alert">
          {error}
        </p>
      )}
      {status === 'ready' && noMatches && (
        <p className="viewer-message" role="status">
          No matches for these words in this document.
        </p>
      )}

      <div className="viewer-body">
        <div className="viewer-container" ref={containerRef}>
          <div className="pdfViewer" ref={viewerRef} />
        </div>
      </div>
    </div>
  );
}
