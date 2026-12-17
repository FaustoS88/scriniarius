import { Injectable } from '@nestjs/common';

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

// Reads with Tesseract the text a file does not carry: a photo, or the pages of a PDF without a text layer
@Injectable()
export class OcrService {
  // Tesseract's codes joined by +, installed in the image when it is built
  readonly languages = Bun.env.OCR_LANGUAGES || 'eng';

  // The text of the file at `path`, page by page; undefined for a PDF with text on every page, which the pipeline reads
  async read(path: string, type: FileType): Promise<string | undefined> {
    if (type !== 'application/pdf') return this.tesseract(path);
    // pdftotext ends every page with a form feed
    const pages = (await this.run(['pdftotext', '-q', path, '-']))
      .toString()
      .split('\f')
      .slice(0, -1);
    if (pages.every(hasText)) return undefined;
    const texts: string[] = [];
    for (const [i, text] of pages.entries()) {
      if (hasText(text)) {
        texts.push(text);
        continue;
      }
      const page = String(i + 1);
      const render = ['pdftoppm', '-r', '300', '-png', '-f', page, '-l', page];
      const image = await this.run([...render, path]);
      texts.push(await this.tesseract('stdin', image));
    }
    return texts.join('\n');
  }

  // The image at `path`, or the one given as input when `path` is stdin
  private async tesseract(path: string, image?: Buffer): Promise<string> {
    const args = ['tesseract', path, 'stdout', '-l', this.languages];
    return (await this.run(args, image)).toString();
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
