import { sessionInputChunks } from './input-chunks.ts';

/** How long a prompt from the table is given to arrive before its Enter, so the CLI reads the Enter as a submit. */
export const SUBMIT_DELAY_MS = 100;
/** The typed line every prompt from the table opens with, ahead of what it asks for. */
export const FROM_TABLE = 'I asked for this from the Agentic Crafting Table.';

/**
 * The terminal input of a prompt to an agent, before its Enter: a short request typed on the input line and its
 * details pasted behind it. An agent treats text that arrives only as a paste as quoted material and waits for the
 * person to say what to do with it, so the request itself is typed. Neither part can end the paste or submit early.
 */
export function promptInput(request: string, details: string) {
  const typed = request.replace(/[\r\n]+/g, ' ').replace(/[\x00-\x1f\x7f-\x9f]/g, '');
  const pasted = details.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
  return sessionInputChunks(`${typed} \x1b[200~${pasted}\x1b[201~`);
}

/**
 * The terminal input of the person's own message to an agent, before its Enter: verbatim, without the table's opening
 * line. The first line is typed; the lines after it follow as one bracketed paste behind it, so a newline cannot submit
 * early. No control character can end the paste or send a key.
 */
export function messageInput(text: string) {
  const [first, ...rest] = text.replace(/\r\n?/g, '\n').replace(/\s+$/, '').split('\n');
  const typed = first.replace(/[\x00-\x1f\x7f-\x9f]/g, '');
  const pasted = rest.join('\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
  return sessionInputChunks(rest.length ? `${typed}\x1b[200~\n${pasted}\x1b[201~` : typed);
}
