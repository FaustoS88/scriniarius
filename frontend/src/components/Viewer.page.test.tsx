import { afterEach, expect, it, mock, spyOn } from 'bun:test';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

let lastPage = 0;
let fetchSpy: ReturnType<typeof spyOn> | undefined;
let bus: FakeBus | undefined;
let dispatched: { name: string; payload: unknown }[] = [];

class FakeBus {
  private readonly handlers = new Map<string, (() => void)[]>();
  on(name: string, handler: () => void) {
    this.handlers.set(name, [...(this.handlers.get(name) ?? []), handler]);
  }
  dispatch(name: string, payload?: unknown) {
    dispatched.push({ name, payload });
    for (const handler of this.handlers.get(name) ?? []) handler();
  }
}

class FakeViewer {
  private page = 1;
  constructor(options: { eventBus: FakeBus }) {
    bus = options.eventBus;
  }
  setDocument() {
    bus?.dispatch('pagesinit');
  }
  get currentPageNumber() {
    return this.page;
  }
  set currentPageNumber(page: number) {
    this.page = page;
    lastPage = page;
  }
  currentScaleValue = '';
  cleanup() {}
}

class FakeEventBus extends FakeBus {}
class FakeFindController {}
class FakeLinkService {
  setViewer() {}
  setDocument() {}
}
class FakeWorker {
  terminate() {}
}

mock.module('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    promise: Promise.resolve({}),
    destroy: () => Promise.resolve(),
  }),
}));
mock.module('pdfjs-dist/web/pdf_viewer.mjs', () => ({
  EventBus: FakeEventBus,
  FindState: { NOT_FOUND: 0, FOUND: 1 },
  PDFFindController: FakeFindController,
  PDFLinkService: FakeLinkService,
  PDFViewer: FakeViewer,
}));
mock.module('pdfjs-dist/web/pdf_viewer.css', () => ({}));
mock.module('pdfjs-dist/build/pdf.worker.min.mjs?worker', () => ({
  default: FakeWorker,
}));

const viewerPath: string = './Viewer.tsx?real';
const { default: Viewer } = (await import(viewerPath)) as typeof import('./Viewer');

afterEach(() => {
  cleanup();
  fetchSpy?.mockRestore();
  fetchSpy = undefined;
  lastPage = 0;
  dispatched = [];
});

it('sets the page it is given and searches for its value when the viewer is ready', async () => {
  fetchSpy = spyOn(globalThis, 'fetch').mockResolvedValue(new Response('pdf'));

  render(
    <Viewer
      title="bill.pdf"
      path="/documents/x/view"
      original="http://localhost:3000/documents/x/file"
      terms={['141,57']}
      entireWord={false}
      initialPage={3}
      onClose={() => {}}
      onSignedOut={() => {}}
    />,
  );

  await waitFor(() => expect(lastPage).toBe(3));
  const find = dispatched.find((event) => event.name === 'find');
  expect(find?.payload).toMatchObject({
    query: ['141,57'],
    entireWord: false,
    highlightAll: true,
  });
  expect(lastPage).toBe(3);
  expect(screen.getByRole('dialog')).toBeTruthy();
});
