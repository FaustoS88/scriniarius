import { describe, expect, it, spyOn } from 'bun:test';
import { Logger } from '@nestjs/common';
import { writeFileSync } from 'node:fs';
import { basename } from 'node:path';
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
  // A new reader each time. The faked Tesseract writes the text and PDF it would write, named after its output path;
  // the other tools print the output given for their name. `fails` names the tools that fail.
  const fake = (outputs: Record<string, string> = {}, fails: string[] = []) => {
    const ocr = new OcrService();
    const run = spyOn(toolsOf(ocr), 'run').mockImplementation((cmd) => {
      if (fails.includes(cmd[0])) throw new Error(`${cmd[0]} failed`);
      if (cmd[0] === 'tesseract') {
        const name = basename(cmd[2]);
        writeFileSync(`${cmd[2]}.txt`, `text read from ${name}`);
        writeFileSync(`${cmd[2]}.pdf`, `text-only PDF ${name}`);
        return Promise.resolve(Buffer.alloc(0));
      }
      return Promise.resolve(Buffer.from(outputs[cmd[0]] ?? ''));
    });
    return { ocr, calls: () => run.mock.calls };
  };

  it('leaves a PDF with text on every page to the pipeline, without Tesseract', async () => {
    const { ocr, calls } = fake({ pdftotext: 'page one\fpage two\f' });

    expect(await ocr.read('files/a', 'application/pdf')).toBeUndefined();
    expect(calls().map(([cmd]) => cmd[0])).toEqual(['pdftotext']);
  });

  it('reads the pages with layout for the bill reader', async () => {
    const { ocr, calls } = fake({ pdftotext: 'page one\fpage two\f' });

    expect(await ocr.pages('files/a')).toEqual(['page one', 'page two']);
    expect(calls()[0]).toEqual([
      ['pdftotext', '-layout', '-q', 'files/a', '-'],
    ]);
  });

  it('reads with Tesseract only the pages without text, and lays their text over them for the viewer', async () => {
    const { ocr, calls } = fake({
      pdftotext: 'the cover\f \n\f',
      pdftoppm: 'PNG of page 2',
      qpdf: 'the text over the scan',
    });

    const read = await ocr.read('files/a', 'application/pdf');
    expect(read?.text).toBe('the cover\ntext read from 2');
    expect(read?.view?.toString()).toBe('the text over the scan');
    const [pdf, render, tesseract, overlay] = calls();
    expect(pdf[0]).toEqual(['pdftotext', '-q', 'files/a', '-']);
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
    const out = tesseract[0][2];
    expect(tesseract[0]).toEqual([
      'tesseract',
      'stdin',
      out,
      '-l',
      'eng',
      '--dpi',
      '300',
      '-c',
      'textonly_pdf=1',
      'txt',
      'pdf',
    ]);
    expect(tesseract[1]?.toString()).toBe('PNG of page 2');
    expect(overlay[0]).toEqual([
      'qpdf',
      '--warning-exit-0',
      'files/a',
      '--overlay',
      `${out}.pdf`,
      '--to=2',
      '--',
      '-',
    ]);
  });

  it('lays the text only over the pages Tesseract read, in page order', async () => {
    const { ocr, calls } = fake({
      pdftotext: ['cover', '', '', 'back'].join('\f') + '\f',
      qpdf: 'copy of the scan',
    });

    const read = await ocr.read('files/a', 'application/pdf');
    expect(read?.text).toBe('cover\ntext read from 2\ntext read from 3\nback');
    const tesseract = calls()
      .filter(([cmd]) => cmd[0] === 'tesseract')
      .map(([cmd]) => cmd[2]);
    expect(tesseract.map((p) => basename(p))).toEqual(['2', '3']);
    expect(calls().at(-1)![0]).toEqual([
      'qpdf',
      '--warning-exit-0',
      'files/a',
      '--overlay',
      `${tesseract[0]}.pdf`,
      '--to=2',
      '--',
      '--overlay',
      `${tesseract[1]}.pdf`,
      '--to=3',
      '--',
      '-',
    ]);
  });

  it('reads a photo with Tesseract, at 300 dpi and in the languages of OCR_LANGUAGES, and keeps its one-page PDF', async () => {
    Bun.env.OCR_LANGUAGES = 'eng+ita';
    const { ocr, calls } = fake();
    delete Bun.env.OCR_LANGUAGES;

    const read = await ocr.read('files/b', 'image/jpeg');
    expect(read?.text).toBe('text read from photo');
    expect(read?.view?.toString()).toBe('text-only PDF photo');
    const [[cmd]] = calls() as [[string[]]];
    expect(cmd.slice(0, 4)).toEqual(['tesseract', 'files/b', cmd[2], '-l']);
    expect(cmd.slice(4)).toEqual(['eng+ita', '--dpi', '300', 'txt', 'pdf']);
    expect(basename(cmd[2])).toBe('photo');
  });

  it('keeps the text when qpdf cannot make the copy for the viewer, and logs why', async () => {
    const warn = spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const { ocr } = fake({ pdftotext: '\f' }, ['qpdf']);

    expect(await ocr.read('files/a', 'application/pdf')).toEqual({
      text: 'text read from 1',
    });
    expect(warn).toHaveBeenCalledWith(
      'Could not make the viewer copy of files/a: qpdf failed',
    );
    warn.mockRestore();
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
