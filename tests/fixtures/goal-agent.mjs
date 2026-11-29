// A stand-in agent for goal tests: no model, no network. Each submitted prompt is one turn that adds one to the
// `progress` file in its folder with one tool use, between the hooks a Claude Code turn sends. A `die-once` file in its folder makes it
// exit in the middle of its next turn instead. `--show-env NAME` prints a hash of that environment variable, never its value.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2), hook = JSON.parse(args[args.indexOf('--hook') + 1]), nativeId = args[args.indexOf('--native') + 1];
const report = (event, fields = {}) => new Promise(resolve => {
  const child = spawn(hook[0], hook.slice(1), { stdio: ['pipe', 'ignore', 'ignore'] });
  child.on('close', resolve); child.on('error', resolve);
  child.stdin.end(JSON.stringify({ session_id: nativeId, hook_event_name: event, ...fields }));
});
if (args.includes('--resume')) console.log('RESUMED');
if (args.includes('--show-env')) {
  const name = args[args.indexOf('--show-env') + 1], value = process.env[name];
  console.log(`ENV ${name}=${value === undefined ? 'none' : createHash('sha256').update(value).digest('hex').slice(0, 16)}`);
}
await report('SessionStart');
console.log('READY');
process.stdin.setRawMode(true);
let pasting = false, typed = '', turns = 0, busy = false;
const turn = async () => {
  busy = true; turns++;
  console.log(`PROMPT ${turns}`);
  await report('UserPromptSubmit');
  if (existsSync('die-once')) { rmSync('die-once'); console.log('DYING'); process.exit(1); }
  await report('PreToolUse', { tool_name: 'Write' });
  const progress = existsSync('progress') ? Number(readFileSync('progress', 'utf8')) : 0;
  writeFileSync('progress', String(progress + 1));
  await report('Stop');
  busy = false;
};
process.stdin.on('data', data => {
  for (let text = data.toString('latin1'); text;) {
    if (text.startsWith('\x1b[200~')) { pasting = true; text = text.slice(6); continue; }
    if (text.startsWith('\x1b[201~')) { pasting = false; text = text.slice(6); continue; }
    const character = text[0]; text = text.slice(1);
    if (character === '\r' && !pasting) { if (typed && !busy) void turn(); typed = ''; } else typed += character;
  }
});
