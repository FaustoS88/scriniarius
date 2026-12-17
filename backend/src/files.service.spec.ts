import { describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { FilesService } from './files.service';

describe('FilesService', () => {
  const files = new FilesService();

  it.each(['a/b', '../../etc/passwd', '..', '.', 'a\\..\\b'])(
    'keeps the file of the id %p inside the files directory',
    (id) => {
      expect(dirname(files.path(id, 'abc'))).toBe(files.dir);
    },
  );

  it('finds no files to delete before the directory exists', async () => {
    Bun.env.FILES_DIR = join(tmpdir(), `scriniarius-none-${Date.now()}`);
    const none = new FilesService();
    delete Bun.env.FILES_DIR;

    expect(await none.remove('harbour')).toBeUndefined();
    expect(await none.clear()).toBeUndefined();
  });

  it('leaves no temporary file when the file cannot be put in place', () => {
    Bun.env.FILES_DIR = mkdtempSync(join(tmpdir(), 'scriniarius-blocked-'));
    const blocked = new FilesService();
    delete Bun.env.FILES_DIR;
    const hash = createHash('sha256').update('%PDF-').digest('hex');
    const target = blocked.path('harbour', hash);
    // A directory where the file goes makes the rename fail
    mkdirSync(join(target, 'inside'), { recursive: true });

    expect(blocked.store('harbour', Buffer.from('%PDF-'))).rejects.toThrow();
    expect(readdirSync(blocked.dir)).toEqual([basename(target)]);
    rmSync(blocked.dir, { recursive: true });
  });

  it('removes every file of an id but the ones whose hashes it is given', async () => {
    Bun.env.FILES_DIR = mkdtempSync(join(tmpdir(), 'scriniarius-keep-'));
    const kept = new FilesService();
    delete Bun.env.FILES_DIR;
    const one = await kept.store('harbour', Buffer.from('one'));
    await kept.store('harbour', Buffer.from('two'));
    const three = await kept.store('harbour', Buffer.from('three'));

    await kept.remove('harbour', one.hash, three.hash);

    expect(readdirSync(kept.dir).sort()).toEqual(
      [
        basename(kept.path('harbour', one.hash)),
        basename(kept.path('harbour', three.hash)),
      ].sort(),
    );
    rmSync(kept.dir, { recursive: true });
  });
});
