import { createHash } from 'node:crypto';
import { rmdirSync } from 'node:fs';
import { resolve } from 'node:path';

/** The folder of a data folder's box sockets (links and tool endpoints): under /tmp, since a socket path has a length
 * limit, and named by the user and a short hash of the data folder, so two workspaces of one user never share one. */
export function boxRuntimeFolder(dataDirectory: string, uid: number | string) {
  return `/tmp/act-box-${uid}-${createHash('sha256').update(resolve(dataDirectory)).digest('hex').slice(0, 8)}`;
}
/** Removes the folder when the service stops, only if nothing is left in it. */
export function removeBoxRuntimeFolder(folder: string) {
  try { rmdirSync(folder); } catch { /* Not empty, or already gone. */ }
}
