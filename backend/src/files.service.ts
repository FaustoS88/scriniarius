import { Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const sha256 = (data: string | Buffer) =>
  createHash('sha256').update(data).digest('hex');

// The uploaded files, in one directory, each named after the SHA-256 of its document's id and of its content
@Injectable()
export class FilesService {
  // Relative to where the API starts: /app/files in the image, where the compose mounts the files volume
  readonly dir = Bun.env.FILES_DIR ?? 'files';

  // The id goes in only as a hash, so an id holding / or .. never leaves the directory
  path(id: string, hash: string): string {
    return join(this.dir, `${sha256(id)}-${hash}`);
  }

  // Writes to a temporary name and renames it into place, unless the file is already there; `written` says whether this call wrote it
  async store(
    id: string,
    content: Buffer,
  ): Promise<{ hash: string; written: boolean }> {
    const hash = sha256(content);
    const target = this.path(id, hash);
    if (await Bun.file(target).exists()) return { hash, written: false };
    await mkdir(this.dir, { recursive: true });
    const temp = join(this.dir, `.${randomUUID()}`);
    try {
      await writeFile(temp, content);
      await rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
    return { hash, written: true };
  }

  removeOne(id: string, hash: string): Promise<void> {
    return rm(this.path(id, hash), { force: true });
  }

  // Every file of an id but the ones with the hashes `keep`
  async remove(id: string, ...keep: (string | undefined)[]): Promise<void> {
    const prefix = `${sha256(id)}-`;
    const names = await this.names();
    await this.removeAll(
      names.filter(
        (n) => n.startsWith(prefix) && !keep.includes(n.slice(prefix.length)),
      ),
    );
  }

  // Empties the directory and keeps it, since the volume is mounted on it
  async clear(): Promise<void> {
    await this.removeAll(await this.names());
  }

  // Waits for every removal before throwing a failure, so none is still running when the next upload or delete starts
  private async removeAll(names: string[]): Promise<void> {
    const results = await Promise.allSettled(
      names.map((n) => rm(join(this.dir, n), { force: true, recursive: true })),
    );
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
  }

  // In development the directory appears with the first upload: until then there are no files
  private names(): Promise<string[]> {
    return readdir(this.dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
  }
}
