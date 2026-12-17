import { afterEach, expect, it, mock, spyOn } from 'bun:test';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PdfUploader } from './PdfUploader';

// Every request gets this answer; a string body goes as it is, anything else as JSON
function answer(status: number, body: unknown, statusText = '') {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  // A second spyOn gives back the same spy, so an earlier answer's calls are cleared
  return spyOn(globalThis, 'fetch').mockClear().mockImplementation((async () => new Response(text, { status, statusText })) as unknown as typeof fetch);
}

function upload(file: File, onSignedOut = () => {}) {
  const { container } = render(<PdfUploader onSignedOut={onSignedOut} />);
  fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [file] } });
  fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
}

afterEach(() => {
  cleanup();
  mock.restore();
});

const pdf = new File(['%PDF-1.4 aardvark'], 'report.pdf', { type: 'application/pdf' });

it('offers the PDFs, JPEGs and PNGs the API takes', () => {
  const { container } = render(<PdfUploader onSignedOut={() => {}} />);

  expect(container.querySelector('input[type=file]')?.getAttribute('accept')).toBe('application/pdf,image/jpeg,image/png');
});

it('posts the chosen PDF as multipart with its name and shows the id it was indexed with', async () => {
  const fetch = answer(201, { indexed: '42' });
  upload(pdf);

  expect(await screen.findByText('Indexed with ID 42')).toBeTruthy();
  const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('http://localhost:3000/search/index');
  expect(init.method).toBe('POST');
  expect(init.credentials).toBe('include');
  // A Content-Type set by hand would lack the boundary the browser adds
  expect(init.headers).toBeUndefined();
  const form = init.body as FormData;
  expect(form.get('title')).toBe('report.pdf');
  expect(await (form.get('file') as File).text()).toBe('%PDF-1.4 aardvark');
});

// The body the API sends for a file over its limit
it('shows the reason the API gives for a failed upload', async () => {
  answer(413, { message: 'File too large', error: 'Payload Too Large', statusCode: 413 }, 'Payload Too Large');
  upload(pdf);

  expect(await screen.findByText('Error: Upload failed: File too large')).toBeTruthy();
});

// A proxy in front of the API answers with a page, not JSON
const proxyPage = '<html><body><h1>413 Request Entity Too Large</h1></body></html>';

it('shows the status text when a failed upload has no JSON body', async () => {
  answer(413, proxyPage, 'Payload Too Large');
  upload(pdf);

  expect(await screen.findByText('Error: Upload failed: Payload Too Large')).toBeTruthy();
});

it('shows the HTTP status when a failed upload has no reason and no status text, as over HTTP/2', async () => {
  answer(413, proxyPage);
  upload(pdf);

  expect(await screen.findByText('Error: Upload failed: HTTP 413')).toBeTruthy();
});

it('keeps the button off until a file is chosen', () => {
  render(<PdfUploader onSignedOut={() => {}} />);

  expect((screen.getByRole('button', { name: 'Upload' }) as HTMLButtonElement).disabled).toBe(true);
});

it('asks for the password when the API answers 401', async () => {
  answer(401, { message: 'Sign in first, at POST /auth/login', statusCode: 401 });
  const onSignedOut = mock();
  upload(pdf, onSignedOut);

  await waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
  // Once the upload has ended, no error is shown
  await screen.findByRole('button', { name: 'Upload' });
  expect(screen.queryByText(/Error/)).toBeNull();
});
