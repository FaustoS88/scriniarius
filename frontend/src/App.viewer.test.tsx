import { afterEach, expect, it, mock, spyOn } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SearchHit } from './useSearch';

interface ViewerProps {
  title: string;
  path: string;
  original: string;
  terms: string[];
  entireWord: boolean;
  initialPage?: number;
  onClose: () => void;
  onSignedOut: () => void;
}

let shown: ViewerProps | null = null;

mock.module('./components/Viewer', () => ({
  default: (props: ViewerProps) => {
    shown = props;
    return (
      <div role="dialog" aria-label={props.title}>
        <span data-testid="terms">{props.terms.join(' | ')}</span>
        <span data-testid="path">{props.path}</span>
        <span data-testid="entire-word">{String(props.entireWord)}</span>
        <button onClick={props.onClose}>Close viewer</button>
      </div>
    );
  },
}));

const { default: App } = await import('./App');

const original = { name: 'report.pdf', size: 10, sha256: 'a'.repeat(64) };
const hit: SearchHit = {
  _id: 'a/b',
  _source: {
    title: 'report.pdf',
    attachment: { content: 'the harbour survey', content_type: 'application/pdf' },
    original,
  },
  highlight: { 'attachment.content': ['the <em>harbour</em> survey'] },
};

function search(query: string) {
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), { target: { value: query } });
}

let fetchSpy: ReturnType<typeof spyOn> | undefined;

function answer(hits: SearchHit[]) {
  fetchSpy = spyOn(globalThis, 'fetch').mockClear().mockImplementation(
    (async () => new Response(JSON.stringify(hits), { status: 200 })) as unknown as typeof fetch,
  );
}

afterEach(() => {
  cleanup();
  fetchSpy?.mockRestore();
  window.history.replaceState(null, '', '/');
  shown = null;
});

it('opens the viewer on a plain click, with the words of the search and the copy for the viewer', async () => {
  const withView: SearchHit = { ...hit, _source: { ...hit._source, view: { sha256: 'b'.repeat(64) } } };
  answer([withView]);
  render(<App />);
  search('harbour');

  const link = await screen.findByRole('link', { name: 'report.pdf' });
  expect(fireEvent.click(link)).toBe(false);

  expect(await screen.findByRole('dialog', { name: 'report.pdf' })).toBeTruthy();
  expect(shown?.terms).toEqual(['harbour']);
  expect(shown?.entireWord).toBe(true);
  expect(shown?.path).toBe('/documents/a%2Fb/view');
  expect(shown?.original).toBe('http://localhost:3000/documents/a%2Fb/file');
});

it('opens a hit without a copy from the uploaded file itself', async () => {
  answer([hit]);
  render(<App />);
  search('harbour');

  fireEvent.click(await screen.findByRole('link', { name: 'report.pdf' }));

  expect(await screen.findByRole('dialog')).toBeTruthy();
  expect(shown?.path).toBe('/documents/a%2Fb/file');
});

it('opens the viewer with a quoted phrase whole and an excluded word left out', async () => {
  answer([hit]);
  render(<App />);
  search('"harbour survey" -draft');

  fireEvent.click(await screen.findByRole('link', { name: 'report.pdf' }));

  expect(await screen.findByRole('dialog')).toBeTruthy();
  expect(shown?.terms).toEqual(['harbour survey']);
  expect(screen.getByTestId('terms').textContent).toBe('harbour survey');
});

it('keeps an old photo a link that downloads, since it has no copy for the viewer', async () => {
  const photo: SearchHit = {
    ...hit,
    _source: { ...hit._source, attachment: { content: 'a pangolin', content_type: 'image/jpeg' } },
  };
  answer([photo]);
  render(<App />);
  search('pangolin');

  const link = await screen.findByRole('link', { name: 'report.pdf' });
  expect(fireEvent.click(link)).toBe(true);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(shown).toBeNull();
});

it('leaves a click with Cmd or Ctrl, or the middle button, to the browser', async () => {
  answer([hit]);
  render(<App />);
  search('harbour');
  const link = await screen.findByRole('link', { name: 'report.pdf' });

  // happy-dom would navigate; the document listener sees whether the page's own handler let the click through
  let wasPrevented = true;
  const guard = (event: Event) => {
    wasPrevented = event.defaultPrevented;
    event.preventDefault();
  };
  document.addEventListener('click', guard);
  try {
    fireEvent.click(link, { ctrlKey: true });
    expect(wasPrevented).toBe(false);
    fireEvent.click(link, { metaKey: true });
    expect(wasPrevented).toBe(false);
    fireEvent.click(link, { button: 1 });
    expect(wasPrevented).toBe(false);
  } finally {
    document.removeEventListener('click', guard);
  }
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(shown).toBeNull();
});

it('opens a confirmed bill value on its page, with the value highlighted', async () => {
  const withBill: SearchHit = {
    ...hit,
    _source: {
      ...hit._source,
      bill: {
        fields: [{ name: 'subtotal', value: '11700', raw: '117,00', page: 2, confirmed: true }],
        checks: [{ name: 'total', ok: true }],
      },
    },
  };
  answer([withBill]);
  render(<App />);
  search('harbour');

  const fieldLink = await screen.findByRole('link', {
    name: 'Subtotal 117,00 €',
  });
  expect(fieldLink.getAttribute('href')).toBe(
    `http://localhost:3000/documents/a%2Fb/file?sha256=${'a'.repeat(64)}`,
  );
  fireEvent.click(fieldLink);

  expect(await screen.findByRole('dialog', { name: 'report.pdf' })).toBeTruthy();
  expect(shown?.terms).toEqual(['117,00']);
  expect(shown?.entireWord).toBe(false);
  expect(shown?.initialPage).toBe(2);
  expect(shown?.path).toBe(
    `/documents/a%2Fb/file?sha256=${'a'.repeat(64)}`,
  );
  expect(shown?.original).toBe(
    `http://localhost:3000/documents/a%2Fb/file?sha256=${'a'.repeat(64)}`,
  );
});

it('shows an unconfirmed bill value as something to review, not as a link', async () => {
  const withBill: SearchHit = {
    ...hit,
    _source: {
      ...hit._source,
      bill: {
        fields: [{ name: 'issued', value: '2026-09-25', raw: '25/09/2026', page: 1, confirmed: false }],
        checks: [],
      },
    },
  };
  answer([withBill]);
  render(<App />);
  search('harbour');

  expect(await screen.findByText('25/09/2026')).toBeTruthy();
  expect(screen.getByText('To review')).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Issued 25/09/2026' })).toBeNull();
});

it('closes the viewer when it asks to', async () => {
  answer([hit]);
  render(<App />);
  search('harbour');

  fireEvent.click(await screen.findByRole('link', { name: 'report.pdf' }));
  expect(await screen.findByRole('dialog')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close viewer' }));

  expect(screen.queryByRole('dialog')).toBeNull();
});

it('uses the words of the results shown while a new query is still waiting', async () => {
  answer([hit]);
  render(<App />);
  search('harbour');
  const link = await screen.findByRole('link', { name: 'report.pdf' });

  search('wind');
  fireEvent.click(link);

  expect(await screen.findByRole('dialog')).toBeTruthy();
  expect(shown?.terms).toEqual(['harbour']);
});

it('closes the viewer when signing out succeeds', async () => {
  answer([hit]);
  render(<App />);
  search('harbour');
  fireEvent.click(await screen.findByRole('link', { name: 'report.pdf' }));
  expect(await screen.findByRole('dialog')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

  expect(await screen.findByLabelText('Password')).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('opens an evidence link from the bill review at its page with the quote', async () => {
  const report = {
    todo: [
      {
        id: 'due-a',
        text: 'This bill is due on 30/09/2026.',
        evidence: [
          {
            documentId: 'a',
            title: 'a.pdf',
            page: 2,
            quote: '30/09/2026',
            sha256: 'b'.repeat(64),
          },
        ],
      },
    ],
    changed: [],
    doesNotAddUp: [],
  };
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
    url: string,
    init?: RequestInit,
  ) => {
    if (init?.method === 'POST' && url.endsWith('/search/index')) {
      return new Response(JSON.stringify({ indexed: 'a' }), { status: 201 });
    }
    if (url.endsWith('/bill-review')) {
      return new Response(JSON.stringify(report), { status: 200 });
    }
    throw new Error(`unexpected request: ${url}`);
  }) as unknown as typeof fetch);
  const { container } = render(<App />);
  const file = new File(['%PDF-1.4 bill'], 'bill.pdf', {
    type: 'application/pdf',
  });

  fireEvent.change(container.querySelector('input[type=file]')!, {
    target: { files: [file] },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
  fireEvent.click(
    await screen.findByRole('link', { name: 'a.pdf, page 2: 30/09/2026' }),
  );

  expect(await screen.findByRole('dialog', { name: 'a.pdf' })).toBeTruthy();
  expect(shown?.terms).toEqual(['30/09/2026']);
  expect(shown?.initialPage).toBe(2);
  expect(shown?.entireWord).toBe(false);
  expect(shown?.path).toBe(
    `/documents/a/file?sha256=${'b'.repeat(64)}`,
  );
  expect(shown?.original).toBe(
    `http://localhost:3000/documents/a/file?sha256=${'b'.repeat(64)}`,
  );
});
