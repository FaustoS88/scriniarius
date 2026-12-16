import { describe, expect, it } from 'bun:test';
import { dirname, join } from 'node:path';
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
});
