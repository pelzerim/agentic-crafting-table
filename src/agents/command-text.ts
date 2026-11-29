/** A command's arguments as the person reviews them: each its own quoted token, so `["tool -c x"]` and `["tool", "-c", "x"]`
 * look different, with line breaks, control, format (bidirectional, zero-width) and unusual space characters escaped. */
export const shownArguments = (argv: readonly string[]) => argv.map(argument => JSON.stringify(argument)
  .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|(?! )\p{Zs}/gu, character => `\\u{${character.codePointAt(0)!.toString(16).toUpperCase()}}`));
