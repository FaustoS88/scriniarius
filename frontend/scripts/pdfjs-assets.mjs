// Copies the files PDF.js loads at runtime into public/pdfjs, which Vite serves in development and in the built page
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, 'public', 'pdfjs');
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const dir of ['wasm', 'standard_fonts', 'cmaps']) {
  cpSync(join(root, 'node_modules', 'pdfjs-dist', dir), join(target, dir), {
    recursive: true,
  });
}
