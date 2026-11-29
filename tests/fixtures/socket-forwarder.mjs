// Stands in for ssh -N -L local:remote in runtime tests: forwards every connection to the local socket to the remote one,
// replacing a stale local socket, until it is ended. No network and no ssh.
import { connect, createServer } from 'node:net';
import { rmSync } from 'node:fs';

const [local, remote] = process.argv.slice(2);
rmSync(local, { force: true });
const server = createServer(client => {
  const upstream = connect(remote);
  client.pipe(upstream).pipe(client);
  const end = () => { client.destroy(); upstream.destroy(); };
  client.on('error', end); upstream.on('error', end); client.on('close', end); upstream.on('close', end);
});
server.listen(local);
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { server.close(); rmSync(local, { force: true }); process.exit(0); });
