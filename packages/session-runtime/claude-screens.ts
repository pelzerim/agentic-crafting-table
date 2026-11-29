import { boxLastLines } from '../remote-boxes/box-text.ts';

/** A terminal's output as plain lines: cursor moves forward and to a column become spaces (Claude Code places words with
 * them), every other escape and control character goes, and each line is cut. Token-shaped strings are masked unless `mask`
 * is false, for the app's own reading of a screen that is never shown or kept. */
export function screenLines(output: string, count = 40, mask = true) {
  // Words placed by a column (CHA, "ESC [ n G") are separated as words moved forward are.
  const spaced = output.slice(-256 * 1024).replace(/\u001b\[(\d*)C/g, (_, n: string) => ' '.repeat(Math.min(Number(n || 1), 20))).replace(/\u001b\[\d*G/g, ' ').replace(/\r(?!\n)/g, '\n');
  return boxLastLines(spaced, count, 200).map(line => { const plain = line.replace(/ {2,}/g, ' ').trim(); return mask ? maskTokens(plain) : plain; }).filter(Boolean);
}
/** Strings shaped like a sign-in or an API token are not shown or kept. */
export const maskTokens = (line: string) => line.replace(/\b(sk-ant-[\w-]+|gh[opsu]_[A-Za-z0-9]{20,}|github_pat_[\w]+|[A-Za-z0-9_+=-]{40,})/g, '[token]');

/** What a Claude Code that reads no prompt is waiting for, from its screen, or undefined when nothing known shows. */
const WAITS: [RegExp, string][] = [
  [/notloggedin|run\/login|selectloginmethod/, 'a sign-in: give the agent a Claude sign-in secret'],
  [/choosethetextstyle|let'sgetstarted/, 'its first-run screen (the theme)'],
  [/trustthisfolder|isthisaprojectyoucreated/, 'the question whether to trust the folder'],
  [/bypasspermissionsmode/, 'the confirmation for running without permission prompts'],
  [/doyouwanttousethisapikey/, 'the question whether to use an API key'],
];
export function claudeWaitsFor(lines: readonly string[]) {
  const flat = lines.join('').replace(/\s+/g, '').toLowerCase();
  return WAITS.find(([pattern]) => pattern.test(flat))?.[1];
}

// Compared without whitespace: how the words are spaced depends on how the screen was drawn.
const YES_TRUST = /^(?:❯)?(?:\d+\.)?Yes,Itrustthisfolder$/, NO_EXIT = /^(?:❯)?(?:\d+\.)?No,exit$/;
/**
 * Claude Code's folder trust screen, when it shows: the folder it names (its lines between "Accessing workspace:" and the
 * question, joined) and the keys that choose "Yes, I trust this folder" from where the cursor stands, then Enter. Undefined
 * for any other screen, or one whose options or cursor cannot be read.
 */
export function trustScreen(screen: readonly string[]) {
  // A dialog's frame is not part of its text.
  const lines = screen.map(line => line.replace(/^[│┃|\s]+|[│┃|\s]+$/g, '')), bare = lines.map(line => line.replace(/\s+/g, ''));
  const start = bare.findIndex(line => line.startsWith('Accessingworkspace:')), question = bare.findIndex(line => line.includes('Isthisaprojectyoucreatedoroneyoutrust?'));
  if (start < 0 || question <= start) return undefined;
  // The folder's own lines, joined: a long one wraps at the screen's width.
  const folder = [lines[start].replace(/^Accessing\s*workspace:\s*/, ''), ...lines.slice(start + 1, question).filter(line => !/^Quick\s*safety\s*check:/.test(line))].join('').trim();
  const options = bare.slice(question).filter(line => YES_TRUST.test(line) || NO_EXIT.test(line));
  const yes = options.findIndex(line => YES_TRUST.test(line)), cursor = options.findIndex(line => line.startsWith('❯'));
  if (!folder || options.length !== 2 || yes < 0 || cursor < 0) return undefined;
  return { folder, keys: `${(yes > cursor ? '\u001b[B' : '\u001b[A').repeat(Math.abs(yes - cursor))}\r` };
}
