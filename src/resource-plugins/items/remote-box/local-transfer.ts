import { execFile } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TransferFile, TransferSources } from './transfer.ts';

/** The regular files under a folder by relative path, without following links, at most four folders deep. */
function regularFiles(folder: string, prefix = '', depth = 0): TransferFile[] {
  if (depth > 4) return [];
  return readdirSync(folder).flatMap(name => {
    const path = join(folder, name), stat = lstatSync(path), relative = prefix ? `${prefix}/${name}` : name;
    return stat.isDirectory() ? regularFiles(path, relative, depth + 1) : stat.isFile() ? [{ path: relative, size: stat.size }] : [];
  });
}
/** The transfer list's sources in `home` on this computer: git without a shell, the agent's skill folders and standing
 * instructions. Nothing is followed through a link: a linked file or folder is not offered, and reading one fails. */
export function localTransferSources(home: string): TransferSources {
  return {
    git: (folder, args) => new Promise(resolve => execFile('git', folder ? ['-C', folder, ...args] : args, { timeout: 10_000 }, (error, stdout) => resolve(error ? undefined : stdout.split('\n')[0].trim() || undefined))),
    skills: () => {
      const root = join(home, '.claude', 'skills');
      try { return readdirSync(root).filter(name => lstatSync(join(root, name)).isDirectory()).map(name => ({ name, folder: join(root, name), files: regularFiles(join(root, name)) })); } catch { return []; }
    },
    instructions: () => { const path = join(home, '.claude', 'CLAUDE.md'); try { return lstatSync(path).isFile() ? path : undefined; } catch { return undefined; } },
    read: path => {
      const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        if (!fstatSync(descriptor).isFile()) throw new Error(`${path} is not a regular file`);
        return readFileSync(descriptor);
      } finally { closeSync(descriptor); }
    },
  };
}
