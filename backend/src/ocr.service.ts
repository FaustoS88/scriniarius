import { Injectable, Logger } from '@nestjs/common';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type FileType = 'application/pdf' | 'image/jpeg' | 'image/png';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// What a file is, from its first bytes; undefined for any file the API does not index
export function fileType(data: Buffer): FileType | undefined {
  if (data.subarray(0, 5).toString('latin1') === '%PDF-')
    return 'application/pdf';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff)
    return 'image/jpeg';
  if (data.subarray(0, 8).equals(PNG)) return 'image/png';
  return undefined;
}

const hasText = (text: string) => /\S/.test(text);

// The text Tesseract read, and the copy of the file that carries it for the viewer
export interface OcrRead {
  text: string;
  view?: Buffer;
}

// Reads with Tesseract the text a file does not carry: a photo, or the pages of a PDF without a text layer
@Injectable()
export class OcrService {
  // Tesseract's codes joined by +, installed in the image when it is built
  readonly languages = Bun.env.OCR_LANGUAGES || 'eng';
  private readonly logger = new Logger(OcrService.name);

  // The text of the file at `path`, page by page, and a copy with that text over it for the viewer;
  // undefined for a PDF with text on every page, which the pipeline reads and the viewer opens as it is
  async read(path: string, type: FileType): Promise<OcrRead | undefined> {
    let pages: string[] | undefined;
    if (type === 'application/pdf') {
      // pdftotext ends every page with a form feed
      pages = (await this.run(['pdftotext', '-q', path, '-']))
        .toString()
        .split('\f')
        .slice(0, -1);
      if (pages.every(hasText)) return undefined;
    }
    const dir = await mkdtemp(join(tmpdir(), 'ocr-'));
    try {
      if (pages) return await this.readPages(path, pages, dir);
      const read = await this.tesseract(path, join(dir, 'photo'), [
        '--dpi',
        '300',
      ]);
      return read;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  // The page texts as pdftotext lays them out, for the bill reader; Tika still supplies the searchable text.
  async pages(path: string): Promise<string[]> {
    return (await this.run(['pdftotext', '-layout', '-q', path, '-']))
      .toString()
      .split('\f')
      .slice(0, -1);
  }

  // Reads the pages without text, and lays their text over them with qpdf; a copy that cannot be made leaves the text alone
  private async readPages(
    path: string,
    pages: string[],
    dir: string,
  ): Promise<OcrRead> {
    const texts: string[] = [];
    const overlaid: number[] = [];
    for (const [i, text] of pages.entries()) {
      if (hasText(text)) {
        texts.push(text);
        continue;
      }
      const page = String(i + 1);
      const render = ['pdftoppm', '-r', '300', '-png', '-f', page, '-l', page];
      const image = await this.run([...render, path]);
      const read = await this.tesseract(
        'stdin',
        join(dir, page),
        ['--dpi', '300', '-c', 'textonly_pdf=1'],
        image,
      );
      texts.push(read.text);
      overlaid.push(i + 1);
    }
    const text = texts.join('\n');
    try {
      return { text, view: await this.overlay(path, dir, overlaid) };
    } catch (error: unknown) {
      this.logger.warn(
        `Could not make the viewer copy of ${path}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return { text };
    }
  }

  // The original with the text-only PDF of each page Tesseract read laid over that page
  private overlay(path: string, dir: string, pages: number[]): Promise<Buffer> {
    const args = ['qpdf', '--warning-exit-0', path];
    for (const page of pages) {
      args.push('--overlay', join(dir, `${page}.pdf`), `--to=${page}`, '--');
    }
    args.push('-');
    return this.run(args);
  }

  // The text Tesseract reads from the image at `path`, or from the image given as input when `path` is stdin;
  // `out` names the text and PDF files Tesseract writes beside each other
  private async tesseract(
    path: string,
    out: string,
    options: string[],
    image?: Buffer,
  ): Promise<OcrRead> {
    const args = [
      'tesseract',
      path,
      out,
      '-l',
      this.languages,
      ...options,
      'txt',
      'pdf',
    ];
    await this.run(args, image);
    return {
      text: await readFile(`${out}.txt`, 'utf8'),
      view: await readFile(`${out}.pdf`),
    };
  }

  // Runs a tool and gives its output; one that fails throws with what it printed, one that is stopped, as after two minutes, names the signal
  protected async run(cmd: string[], input?: Buffer): Promise<Buffer> {
    const proc = Bun.spawn(cmd, {
      // Only PATH, so the API's key and password never reach a tool reading an upload
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
      stdin: input ?? 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 120_000,
    });
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).arrayBuffer(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (proc.signalCode)
      throw new Error(`${cmd[0]} was stopped by ${proc.signalCode}`);
    if (code !== 0)
      throw new Error(`${cmd[0]} failed: ${err.trim() || `exit ${code}`}`);
    return Buffer.from(out);
  }
}
