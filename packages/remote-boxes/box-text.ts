/** Text that comes from a box is the box's to write, and the box is hostile: it enters this computer cut to a fixed size,
 * without terminal escapes or control characters, before it is stored or shown. */
const ESCAPES = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])/g;
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
export const BOX_LINE_WIDTH = 300;
const clean = (text: string) => text.replace(ESCAPES, '').replace(/\t/g, ' ').replace(CONTROL, '');

/** At most `count` non-empty lines of at most `width` characters each. */
export function boxLines(text: string, count: number, width = BOX_LINE_WIDTH) {
  return text.slice(0, count * (width + 1) * 4).split(/\r?\n/).map(line => clean(line).trimEnd().slice(0, width)).filter(line => line.trim()).slice(0, count);
}
/** The last `count` lines, for a log whose end matters. */
export function boxLastLines(text: string, count: number, width = BOX_LINE_WIDTH) {
  return text.slice(-count * (width + 1) * 4).split(/\r?\n/).map(line => clean(line).trimEnd().slice(0, width)).filter(line => line.trim()).slice(-count);
}
/** One line of at most `width` characters, its line breaks made spaces. */
export function boxLine(text: string, width: number) { return clean(text.slice(0, width * 4).replace(/\r?\n/g, ' ')).trim().slice(0, width); }
/** Every string inside a value from a box, cleaned and cut to `width`. */
export function boxValues<T>(value: T, width = 2000): T {
  if (typeof value === 'string') return boxLine(value, width) as T;
  if (Array.isArray(value)) return value.map(entry => boxValues(entry, width)) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, boxValues(entry, width)])) as T;
  return value;
}

/** A provider's error text with account ids, resource names and resource ids masked, for what is kept and shown in
 * Settings; the card says a plain sentence instead. */
export function maskAccountText(text: string) {
  return text.replace(/\barn:[^\s"',)]+/g, '[resource name]').replace(/\b\d{12}\b/g, '[account]')
    .replace(/\b(?:i|vol|sir|sg|subnet|ami|snap|eni|vpc|igw|rtb|lt)-[0-9a-f]{6,17}\b/g, '[resource]');
}
