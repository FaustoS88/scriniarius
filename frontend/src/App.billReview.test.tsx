import { afterEach, expect, it, spyOn } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import App from './App';
import type { BillReviewReport } from './billReview';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

const report: BillReviewReport = {
  todo: [
    {
      id: 'due-a',
      text: 'This bill is due on 30/09/2026.',
      evidence: [
        { documentId: 'a', title: 'a.pdf', page: 1, quote: '30/09/2026' },
      ],
    },
  ],
  changed: [],
  doesNotAddUp: [],
};

it('shows the bill review after a bill has been uploaded', async () => {
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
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

  expect(await screen.findByText(report.todo[0].text)).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Bill review' })).toBeTruthy();
  expect(fetchSpy).toHaveBeenCalledWith(
    'http://localhost:3000/bill-review',
    expect.objectContaining({ credentials: 'include' }),
  );
});

it('keeps the bill review reachable after a reload', async () => {
  spyOn(globalThis, 'fetch').mockImplementation((async (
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
  const first = render(<App />);
  const file = new File(['%PDF-1.4 bill'], 'bill.pdf', {
    type: 'application/pdf',
  });

  fireEvent.change(first.container.querySelector('input[type=file]')!, {
    target: { files: [file] },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
  expect(await screen.findByText(report.todo[0].text)).toBeTruthy();
  expect(window.location.search).toBe('?review=1');

  first.unmount();
  render(<App />);

  expect(await screen.findByText(report.todo[0].text)).toBeTruthy();
});

it('opens the bill review from its button without uploading again', async () => {
  spyOn(globalThis, 'fetch').mockImplementation((async (
    url: string,
  ) => {
    if (url.endsWith('/bill-review')) {
      return new Response(JSON.stringify(report), { status: 200 });
    }
    throw new Error(`unexpected request: ${url}`);
  }) as unknown as typeof fetch);
  render(<App />);

  fireEvent.click(screen.getByRole('button', { name: 'Bill review' }));

  expect(await screen.findByText(report.todo[0].text)).toBeTruthy();
  expect(window.location.search).toBe('?review=1');
});

it('keeps the bill review through an expired session and closes it on sign out', async () => {
  let expired = true;
  spyOn(globalThis, 'fetch').mockImplementation((async (url: string) => {
    if (url.endsWith('/auth/login')) {
      expired = false;
      return new Response(null, { status: 204 });
    }
    if (url.endsWith('/auth/logout')) return new Response(null, { status: 204 });
    if (url.endsWith('/bill-review')) {
      return expired
        ? new Response(null, { status: 401 })
        : new Response(JSON.stringify(report), { status: 200 });
    }
    throw new Error(`unexpected request: ${url}`);
  }) as unknown as typeof fetch);
  window.history.replaceState(null, '', '/?review=1');
  render(<App />);

  fireEvent.change(await screen.findByLabelText('Password'), {
    target: { value: 'secret' },
  });
  expect(screen.queryByRole('heading', { name: 'Bill review' })).toBeNull();
  expect(window.location.search).toBe('?review=1');
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

  expect(await screen.findByText(report.todo[0].text)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(await screen.findByLabelText('Password')).toBeTruthy();
  expect(window.location.search).toBe('');
});
