import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import type { Socket } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { BOX_MCP_DIRECTORY } from '../link.ts';

/**
 * The table's tools for an agent on a box (BOX-MCP-03): Claude starts this as its MCP server. It connects to the app's
 * endpoint forwarded over the link, says the box's token and the agent's item, and then carries MCP both ways. While the
 * endpoint is not there yet it holds the first requests for a while; after a drop it connects again with the token read
 * anew and repeats the handshake to the new bridge. Retries are bounded; a request that cannot reach the app answers
 * "not connected".
 */
const directory = process.env.ACT_BOX_MCP_DIRECTORY || BOX_MCP_DIRECTORY, nodeId = process.argv[2] ?? '';
const RETRY_MS = process.env.ACT_BOX_MCP_RETRY_MS ? [Number(process.env.ACT_BOX_MCP_RETRY_MS)] : [1000, 2000, 5000, 10_000, 30_000];
const MAX_ATTEMPTS = 40, HOLD_MS = Number(process.env.ACT_BOX_MCP_HOLD_MS) || 20_000;
const NOT_CONNECTED = 'not connected: the app on the person\'s computer is not connected to this box';

let socket: Socket | undefined, attempts = 0, everConnected = false, holding = true, inputEnded = false;
let initialize: string | undefined, initialized: string | undefined, swallowId: unknown;
const held: string[] = [];
const idOf = (line: string) => { try { return (JSON.parse(line) as { id?: unknown }).id; } catch { return undefined; } };
const methodOf = (line: string) => { try { return (JSON.parse(line) as { method?: unknown }).method; } catch { return undefined; } };
const answerNotConnected = (line: string) => {
  const id = idOf(line);
  if (id !== undefined) process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: NOT_CONNECTED } })}\n`);
};
const finishWhenDone = () => { if (inputEnded && !socket && !held.length) process.exit(0); };
const holdTimer = setTimeout(() => { holding = false; for (const line of held.splice(0)) answerNotConnected(line); finishWhenDone(); }, HOLD_MS);

function open() {
  if (!/^[\w.-]{1,200}$/.test(nodeId)) { holding = false; clearTimeout(holdTimer); for (const line of held.splice(0)) answerNotConnected(line); finishWhenDone(); return; }
  attempts++;
  let token = '';
  try { token = readFileSync(join(directory, 'token'), 'utf8').trim(); } catch { token = ''; }
  const retry = () => { if (attempts < MAX_ATTEMPTS && !inputEnded) setTimeout(open, RETRY_MS[Math.min(attempts - 1, RETRY_MS.length - 1)]); else finishWhenDone(); };
  if (!token) { retry(); return; }
  const next = connect(join(directory, 'app.sock'));
  next.once('error', () => { next.destroy(); if (socket !== next) retry(); });
  next.once('connect', () => {
    socket = next; attempts = 0;
    next.write(`${token} ${nodeId}\n`);
    // A new bridge after a drop needs the handshake the agent already made; its answer is not the agent's.
    if (everConnected && initialize) { swallowId = idOf(initialize); next.write(`${initialize}\n`); if (initialized) next.write(`${initialized}\n`); }
    everConnected = true; holding = false; clearTimeout(holdTimer);
    for (const line of held.splice(0)) next.write(`${line}\n`);
    let buffer = '';
    next.on('data', chunk => {
      buffer += chunk.toString();
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        if (swallowId !== undefined && idOf(line) === swallowId) { swallowId = undefined; continue; }
        process.stdout.write(`${line}\n`);
      }
    });
    next.once('close', () => { if (socket === next) socket = undefined; if (inputEnded) finishWhenDone(); else retry(); });
  });
}

const lines = createInterface({ input: process.stdin });
lines.on('line', line => {
  const method = methodOf(line);
  if (method === 'initialize') initialize = line;
  if (method === 'notifications/initialized') initialized = line;
  if (socket) socket.write(`${line}\n`);
  else if (holding) held.push(line);
  else answerNotConnected(line);
});
lines.on('close', () => { inputEnded = true; if (socket) socket.end(); else if (!holding) finishWhenDone(); });
open();
