import { describe, expect, it, spyOn } from 'bun:test';
import { fileType, OcrService } from './ocr.service';

describe('fileType', () => {
  it.each([
    ['a PDF', Buffer.from('%PDF-1.7\n'), 'application/pdf'],
    ['a JPEG', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), 'image/jpeg'],
    ['a PNG', Buffer.from('\x89PNG\r\n\x1a\n\0\0', 'latin1'), 'image/png'],
  ])('tells %s from its first bytes', (_, data, type) => {
    expect(fileType(data)).toBe(type as ReturnType<typeof fileType>);
  });

  it.each([
    ['a text file named .pdf', Buffer.from('an aardvark\n')],
    ['an HTML page', Buffer.from('<!doctype html><p>hi')],
    ['a PDF header cut short', Buffer.from('%PDF')],
    ['an empty file', Buffer.alloc(0)],
  ])('finds no type the API indexes in %s', (_, data) => {
    expect(fileType(data)).toBeUndefined();
  });
});

// The tools are faked (the last three tests run sh and env instead); CI's smoke test runs the real ones in the API's image
type Run = (cmd: string[], input?: Buffer) => Promise<Buffer>;
const toolsOf = (ocr: OcrService) => ocr as unknown as { run: Run };

describe('OcrService', () => {
  // A new reader each time, whose tools print `outputs`, keyed by the tool's name
  const fake = (outputs: Record<string, string>) => {
    const ocr = new OcrService();
    const run = spyOn(toolsOf(ocr), 'run').mockImplementation((cmd) =>
      Promise.resolve(Buffer.from(outputs[cmd[0]] ?? '')),
    );
    return { ocr, calls: () => run.mock.calls };
  };

  it('leaves a PDF with text on every page to the pipeline, without Tesseract', async () => {
    const { ocr, calls } = fake({ pdftotext: 'page one\fpage two\f' });

    expect(await ocr.read('files/a', 'application/pdf')).toBeUndefined();
    expect(calls().map(([cmd]) => cmd[0])).toEqual(['pdftotext']);
  });

  it('reads with Tesseract only the pages without text, and keeps the order of the pages', async () => {
    const { ocr, calls } = fake({
      pdftotext: 'the cover\f \n\f',
      pdftoppm: 'PNG of page 2',
      tesseract: 'a quokka on the scan',
    });

    expect(await ocr.read('files/a', 'application/pdf')).toBe(
      'the cover\na quokka on the scan',
    );
    const [, render, read] = calls();
    expect(render[0]).toEqual([
      'pdftoppm',
      '-r',
      '300',
      '-png',
      '-f',
      '2',
      '-l',
      '2',
      'files/a',
    ]);
    expect(read[0]).toEqual(['tesseract', 'stdin', 'stdout', '-l', 'eng']);
    expect(read[1]?.toString()).toBe('PNG of page 2');
    expect(calls()).toHaveLength(3);
  });

  it('reads a photo with Tesseract, in the languages of OCR_LANGUAGES', async () => {
    Bun.env.OCR_LANGUAGES = 'eng+ita';
    const { ocr, calls } = fake({ tesseract: 'un pangolino' });
    delete Bun.env.OCR_LANGUAGES;

    expect(await ocr.read('files/b', 'image/jpeg')).toBe('un pangolino');
    expect(calls()).toEqual([
      [['tesseract', 'files/b', 'stdout', '-l', 'eng+ita'], undefined],
    ]);
  });

  it('says a tool was stopped, even after it printed something', () => {
    const ocr = toolsOf(new OcrService());

    expect(
      ocr.run(['sh', '-c', 'echo Estimating resolution >&2; kill -TERM $$']),
    ).rejects.toThrow('sh was stopped by SIGTERM');
  });

  it('throws what a failing tool printed', () => {
    const ocr = toolsOf(new OcrService());

    expect(
      ocr.run(['sh', '-c', 'echo no such page >&2; exit 3']),
    ).rejects.toThrow('sh failed: no such page');
  });

  it("gives a tool only PATH, so the API's key and password do not reach it", async () => {
    const ocr = toolsOf(new OcrService());

    const out = await ocr.run(['env']);
    expect(out.toString()).toBe(`PATH=${process.env.PATH}\n`);
  });
});
