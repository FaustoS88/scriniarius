import { Profiler } from 'react';
import { afterEach, expect, it, mock, spyOn } from 'bun:test';
import { cleanup, configure, fireEvent, render, screen } from '@testing-library/react';
import App from './App';
import type { SearchHit } from './useSearch';

// The search waits 300 ms after typing, so findBy gets more than its default 1 s
configure({ asyncUtilTimeout: 2000 });

// Every request gets this answer; a string body goes as it is, anything else as JSON
function answer(status: number, body: unknown, statusText = '') {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  // A second spyOn gives back the same spy, so an earlier answer's calls are cleared
  return spyOn(globalThis, 'fetch').mockClear().mockImplementation((async () => new Response(text, { status, statusText })) as unknown as typeof fetch);
}

function search(query: string) {
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), { target: { value: query } });
}

afterEach(() => {
  cleanup();
  mock.restore();
  window.history.replaceState(null, '', '/');
});

const pdf: SearchHit = {
  _id: '1',
  _source: { title: 'report.pdf', attachment: { content: 'the aardvark sleeps', content_type: 'application/pdf; charset=UTF-8' } },
  highlight: { 'attachment.content': ['the <em>aardvark</em> sleeps'] },
};
const note: SearchHit = {
  _id: '2',
  _source: { title: 'Field notes', body: 'an aardvark at dusk' },
  highlight: { body: ['an <em>aardvark</em> at dusk'] },
};

it('shows each hit with its title, its type and the matched words marked', async () => {
  const fetch = answer(200, [pdf, note]);
  const { container } = render(<App />);
  search('aardvark');

  expect(await screen.findByText('report.pdf')).toBeTruthy();
  expect(fetch).toHaveBeenCalledWith('http://localhost:3000/search?q=aardvark', expect.anything());
  const [first, second] = screen.getAllByRole('listitem');
  expect(first.querySelector('.type')?.textContent).toBe('PDF');
  expect(second.querySelector('.title')?.textContent).toBe('Field notes');
  expect(second.querySelector('.type')?.textContent).toBe('note');
  expect([...container.querySelectorAll('mark')].map(m => m.textContent)).toEqual(['aardvark', 'aardvark']);
  expect(first.querySelector('.snippet')?.textContent).toBe('the aardvark sleeps');
});

it('labels a photo read by Tesseract with its type', async () => {
  const photo: SearchHit = { _id: '3', _source: { title: 'quay.jpg', attachment: { content: 'a pangolin', content_type: 'image/jpeg' } } };
  answer(200, [photo]);
  render(<App />);
  search('pangolin');

  expect(await screen.findByText('quay.jpg')).toBeTruthy();
  expect(screen.getByRole('listitem').querySelector('.type')?.textContent).toBe('JPEG');
});

it('shows HTML inside a fragment as text, never as markup', async () => {
  const fragment = '<em>aardvark</em> <img src=x onerror=alert(1)>';
  answer(200, [{ ...pdf, highlight: { 'attachment.content': [fragment] } }]);
  const { container } = render(<App />);
  search('aardvark');

  expect(await screen.findByText('report.pdf')).toBeTruthy();
  expect(container.querySelector('img')).toBeNull();
  expect(container.querySelector('.snippet')?.textContent).toBe('aardvark <img src=x onerror=alert(1)>');
});

it('shows the start of the text, and Untitled, for a hit with no highlight and no title', async () => {
  answer(200, [{ _id: '3', _source: { body: `   ${'word '.repeat(50)}` } }]);
  const { container } = render(<App />);
  search('word');

  expect(await screen.findByText('Untitled')).toBeTruthy();
  expect(container.querySelector('.snippet')?.textContent).toBe('word '.repeat(50).trim().slice(0, 160));
});

it('links a result with a file to it, with the id encoded, and leaves one without a file as text', async () => {
  answer(200, [{ ...pdf, _id: 'a/b', _source: { ...pdf._source, original: { name: 'report.pdf', size: 21, sha256: 'abc' } } }, note]);
  render(<App />);
  search('aardvark');

  const link = await screen.findByRole('link', { name: 'report.pdf' });
  expect(link.getAttribute('href')).toBe('http://localhost:3000/documents/a%2Fb/file');
  expect(screen.getByText('Field notes').closest('a')).toBeNull();
  expect(screen.getAllByRole('link')).toHaveLength(1);
});

it('gives no link to a document with a file whose id is . or ..', async () => {
  const original = { name: 'report.pdf', size: 21, sha256: 'abc' };
  answer(200, [
    { ...pdf, _id: '.', _source: { ...pdf._source, title: 'dot', original } },
    { ...pdf, _id: '..', _source: { ...pdf._source, title: 'dots', original } },
  ]);
  render(<App />);
  search('aardvark');

  expect(await screen.findByText('dots')).toBeTruthy();
  expect(screen.queryAllByRole('link')).toHaveLength(0);
});

it('says so when nothing matches', async () => {
  answer(200, []);
  render(<App />);
  search('zebra');

  expect(await screen.findByText('No matches.')).toBeTruthy();
});

it('says Searching… from the first letter until the answer, never No matches. before it', async () => {
  answer(200, []);
  // The status as the DOM shows it after each commit, so a state that lasts a single frame is caught too
  const shown: string[] = [];
  const record = () => shown.push(document.querySelector('[role=status]')?.textContent ?? '');
  render(
    <Profiler id="page" onRender={record}>
      <App />
    </Profiler>,
  );
  const typed = shown.length;
  search('z');

  expect(await screen.findByText('No matches.')).toBeTruthy();
  const after = shown.slice(typed);
  expect(after.filter((s, i) => s !== after[i - 1])).toEqual(['Searching…', 'No matches.']);
});

it('clears the answer when the search is emptied, so the next search starts from Searching… without it', async () => {
  answer(200, [pdf]);
  render(<App />);
  search('aardvark');
  expect(await screen.findByText('report.pdf')).toBeTruthy();

  search('');
  expect(screen.queryByText('report.pdf')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('');

  answer(200, []);
  search('zebra');
  expect(screen.getByRole('status').textContent).toBe('Searching…');
  expect(screen.queryByText('report.pdf')).toBeNull();
  expect(await screen.findByText('No matches.')).toBeTruthy();
});

it('shows why a search failed, instead of no matches', async () => {
  answer(500, { statusCode: 500, message: 'Internal server error' }, 'Internal Server Error');
  render(<App />);
  search('aardvark');

  expect((await screen.findByRole('alert')).textContent).toBe('Internal server error');
  expect(screen.queryByText('No matches.')).toBeNull();
});

// Validation errors carry a list of reasons
it('shows every reason when the API refuses a search with a list', async () => {
  answer(400, { message: ['q must be a string', 'size must be a number'], error: 'Bad Request', statusCode: 400 }, 'Bad Request');
  render(<App />);
  search('aardvark');

  expect((await screen.findByRole('alert')).textContent).toBe('q must be a string; size must be a number');
});

it('shows the status text when the JSON body has no message', async () => {
  answer(502, { statusCode: 502 }, 'Bad Gateway');
  render(<App />);
  search('aardvark');

  expect((await screen.findByRole('alert')).textContent).toBe('Bad Gateway');
});

it('shows the HTTP status when a failed search has no reason and no status text, as over HTTP/2', async () => {
  answer(500, '<html><body><h1>500 Internal Server Error</h1></body></html>');
  render(<App />);
  search('aardvark');

  expect((await screen.findByRole('alert')).textContent).toBe('HTTP 500');
  expect(screen.queryByText('No matches.')).toBeNull();
});

it('opens on the search in the ?q= of the address', async () => {
  window.history.replaceState(null, '', '/?q=aardvark');
  const fetch = answer(200, [pdf]);
  render(<App />);

  expect((screen.getByRole('searchbox', { name: 'Search' }) as HTMLInputElement).value).toBe('aardvark');
  expect(await screen.findByText('report.pdf')).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
});

// Answers by method and path, in order for a path that comes up more than once; each call's init is kept to check its credentials
function route(answers: Record<string, [number, unknown][]>) {
  return spyOn(globalThis, 'fetch')
    .mockClear()
    .mockImplementation((async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${new URL(url).pathname}`;
      const [status, body] = answers[key].length > 1 ? answers[key].shift()! : answers[key][0];
      return new Response(status === 204 ? null : JSON.stringify(body), { status });
    }) as unknown as typeof fetch);
}

it('asks for the password after a 401, signs in and searches again, sending every request with credentials', async () => {
  const fetch = route({
    'GET /search': [
      [401, { message: 'Sign in first, at POST /auth/login', statusCode: 401 }],
      [200, [pdf]],
    ],
    'POST /auth/login': [[204, null]],
  });
  render(<App />);
  search('aardvark');

  const password = await screen.findByLabelText('Password');
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  fireEvent.change(password, { target: { value: 'harbour' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

  expect(await screen.findByText('report.pdf')).toBeTruthy();
  const calls = fetch.mock.calls as unknown as [string, RequestInit][];
  const login = calls.find(([url]) => url === 'http://localhost:3000/auth/login')!;
  expect(login[1].method).toBe('POST');
  expect(JSON.parse(login[1].body as string)).toEqual({ password: 'harbour' });
  expect(calls.map(([url]) => new URL(url).pathname)).toEqual(['/search', '/auth/login', '/search']);
  expect(calls.every(([, init]) => init.credentials === 'include')).toBe(true);
});

it('says Searching… after signing in until the search is answered again, never No matches. before it', async () => {
  route({
    'GET /search': [
      [401, { message: 'Sign in first, at POST /auth/login', statusCode: 401 }],
      [200, []],
    ],
    'POST /auth/login': [[204, null]],
  });
  const shown: string[] = [];
  const record = () => shown.push(document.querySelector('[role=status]')?.textContent ?? '');
  render(
    <Profiler id="page" onRender={record}>
      <App />
    </Profiler>,
  );
  search('zebra');
  fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'harbour' } });
  const typed = shown.length;
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

  expect(await screen.findByText('No matches.')).toBeTruthy();
  // While the form shows there is no status, so only what the search shows after signing in is kept
  const after = shown.slice(typed).filter(s => s);
  expect(after.filter((s, i) => s !== after[i - 1])).toEqual(['Searching…', 'No matches.']);
});

it('shows why a sign-in failed and keeps the form', async () => {
  route({
    'GET /search': [[401, { message: 'Sign in first, at POST /auth/login', statusCode: 401 }]],
    'POST /auth/login': [[401, { message: 'Wrong password', statusCode: 401 }]],
  });
  render(<App />);
  search('aardvark');

  fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'lighthouse' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

  expect((await screen.findByRole('alert')).textContent).toBe('Wrong password');
  expect(screen.getByLabelText('Password')).toBeTruthy();
});

it('signs out and asks for the password', async () => {
  const fetch = route({ 'POST /auth/logout': [[204, null]] });
  render(<App />);

  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

  expect(await screen.findByLabelText('Password')).toBeTruthy();
  const [[url, init]] = fetch.mock.calls as unknown as [string, RequestInit][];
  expect(url).toBe('http://localhost:3000/auth/logout');
  expect(init.method).toBe('POST');
  expect(init.credentials).toBe('include');
});

it('says why a sign-out failed, keeps the session, and signs out when pressed again', async () => {
  route({
    'POST /auth/logout': [
      [500, { message: 'Internal server error', statusCode: 500 }],
      [204, null],
    ],
  });
  render(<App />);

  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Sign out failed: Internal server error');
  expect(screen.getByRole('searchbox', { name: 'Search' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(await screen.findByLabelText('Password')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});
