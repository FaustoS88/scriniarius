import { afterEach, expect, it, mock, spyOn } from 'bun:test';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { BillReviewPanel } from './BillReviewPanel';
import type { BillReviewEvidence, BillReviewReport } from '../billReview';
import type { MouseEvent } from 'react';

const report: BillReviewReport = {
  todo: [
    {
      id: 'due-a',
      text: 'This bill is due in 5 days, on 30/09/2026.',
      evidence: [
        {
          documentId: 'a/b',
          title: 'a.pdf',
          page: 1,
          quote: '30/09/2026',
          sha256: 'a'.repeat(64),
        },
      ],
    },
  ],
  changed: [
    {
      id: 'changed-total-b',
      text: 'The total went from €39.00 to €41.00 (+5.1%).',
      evidence: [
        { documentId: 'old', title: 'old.pdf', page: 1, quote: '39,00' },
        { documentId: 'b', title: 'b.pdf', page: 1, quote: '41,00' },
      ],
    },
  ],
  doesNotAddUp: [
    {
      id: 'check-c-total',
      text: 'Subtotal plus VAT is €121.00, but the invoice total says €122.00.',
      evidence: [{ documentId: 'c', title: 'c.pdf', page: 1, quote: '122,00' }],
    },
  ],
};

function answer(status: number, body: unknown) {
  return spyOn(globalThis, 'fetch')
    .mockClear()
    .mockResolvedValue(new Response(JSON.stringify(body), { status }));
}

afterEach(() => {
  cleanup();
  mock.restore();
});

it('shows the three groups and opens the evidence it links', async () => {
  const fetch = answer(200, report);
  let opened: BillReviewEvidence | undefined;
  const onOpen = (event: MouseEvent<HTMLAnchorElement>, evidence: BillReviewEvidence) => {
    event.preventDefault();
    opened = evidence;
  };
  render(
    <BillReviewPanel
      session={0}
      version={0}
      onSignedOut={() => {}}
      onOpen={onOpen}
    />,
  );

  expect(await screen.findByText('To do')).toBeTruthy();
  expect(screen.getByText('Changed')).toBeTruthy();
  expect(screen.getByText('Does not add up')).toBeTruthy();
  expect(screen.getByText(report.todo[0].text)).toBeTruthy();
  expect(fetch).toHaveBeenCalledWith(
    'http://localhost:3000/bill-review',
    expect.objectContaining({ credentials: 'include' }),
  );

  const link = screen.getByRole('link', {
    name: 'a.pdf, page 1: 30/09/2026',
  });
  expect(link.getAttribute('href')).toBe(
    `http://localhost:3000/documents/a%2Fb/file?sha256=${'a'.repeat(64)}`,
  );
  fireEvent.click(link);
  expect(opened).toEqual(report.todo[0].evidence[0]);
});

it('says so when there are no checks yet', async () => {
  answer(200, { todo: [], changed: [], doesNotAddUp: [] });
  render(
    <BillReviewPanel
      session={0}
      version={0}
      onSignedOut={() => {}}
      onOpen={() => {}}
    />,
  );

  expect(await screen.findByText('No checks on these bills yet.')).toBeTruthy();
});

it('asks for the password when the API answers 401', async () => {
  answer(401, { message: 'Sign in first' });
  const onSignedOut = mock();
  render(
    <BillReviewPanel
      session={0}
      version={0}
      onSignedOut={onSignedOut}
      onOpen={() => {}}
    />,
  );

  await waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
});

it('shows why the bill review could not be read', async () => {
  answer(500, { message: 'OpenSearch failed' });
  render(
    <BillReviewPanel
      session={0}
      version={0}
      onSignedOut={() => {}}
      onOpen={() => {}}
    />,
  );

  expect((await screen.findByRole('alert')).textContent).toContain(
    'OpenSearch failed',
  );
});

it('reads again after another upload', async () => {
  const fetch = answer(200, report);
  const onSignedOut = () => {};
  const onOpen = () => {};
  const { rerender } = render(
    <BillReviewPanel
      session={0}
      version={0}
      onSignedOut={onSignedOut}
      onOpen={onOpen}
    />,
  );

  await screen.findByText('To do');
  expect(fetch).toHaveBeenCalledTimes(1);
  rerender(
    <BillReviewPanel
      session={0}
      version={1}
      onSignedOut={onSignedOut}
      onOpen={onOpen}
    />,
  );
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
});
