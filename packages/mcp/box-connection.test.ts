import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { BoxServiceConnection } from './box-connection.ts';

/** A stand-in service client: answers until it is dropped, as a closed socket would leave it. */
class FakeClient extends EventEmitter {
  dropped = false; calls: string[] = [];
  async call<T = unknown>(method: string): Promise<T> { if (this.dropped) throw Object.assign(new Error('Local service disconnected'), { code: 'CONNECTION_LOST' }); this.calls.push(method); return { method } as T; }
  drop() { this.dropped = true; this.emit('disconnected'); }
  close() { this.dropped = true; }
}

test('a box agent\'s bridge connects to the service again after its connection was lost, says so once, and gives up after a few tries', async () => {
  const made: FakeClient[] = [], said: string[] = [];
  let failNext = 0;
  const connection = new BoxServiceConnection(async () => { if (failNext > 0) { failNext--; throw new Error('connect ECONNREFUSED'); } const client = new FakeClient(); made.push(client); return client; }, line => said.push(line), { waitMs: 1, attempts: 3 });
  assert.deepEqual(await connection.call('read'), { method: 'read' });
  made[0].drop();
  assert.deepEqual(await connection.call('read'), { method: 'read' }, 'a call after a drop goes through a new connection');
  assert.equal(made.length, 2);
  assert.ok(said.some(line => /lost its connection to the app/.test(line)), said.join('\n'));
  made[1].drop(); failNext = 5;
  await assert.rejects(connection.call('read'), /could not reach the app again after 3 tries/);
  connection.close();
});

test('a box bridge\'s connection to the service lives past the deadline it had to connect in, idle or not', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { prepareWorkspace } = await import('../workspace-service/paths.ts');
  const { serveLocal } = await import('../workspace-service/local-rpc.ts');
  const { connectBoxService } = await import('./box-connection.ts');
  const directory = await mkdtemp(join(tmpdir(), 'act-box-bridge-idle-')), paths = prepareWorkspace(directory);
  const server = await serveLocal(paths.socket, paths.secret, method => method === 'hello' ? { protocol: 1 } : { method });
  t.after(async () => { await server.close(); await rm(directory, { recursive: true, force: true }); });
  const client = await connectBoxService(paths.socket, paths.secret, 200);
  t.after(() => client.close());
  let lost = false; client.once('disconnected', () => { lost = true; });
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(lost, false, 'an idle bridge is not cut off when its connect deadline passes');
  assert.deepEqual(await client.call('read'), { method: 'read' });
});
