/** Day 13, A Christmas poem: Christina G. Rossetti, "A Christmas Carol" (1872), the first and the last of its five verses.
 * The text is quoted as printed and never written or altered here; a verse is added only from a checked printed source. Source: Our American Holidays: Christmas, ed. Robert Haven
 * Schauffler, 1907. */
export const VERSES = [
  { number: 1, text: 'In the bleak mid-winter\nFrosty wind made moan,\nEarth stood hard as iron,\nWater like a stone;\nSnow had fallen, snow on snow,\nSnow on snow,\nIn the bleak mid-winter\nLong ago.' },
  { number: 5, text: 'What can I give Him,\nPoor as I am?\nIf I were a shepherd\nI would bring a lamb;\nIf I were a wise man,\nI would do my part,—\nYet what I can I give Him,\nGive my heart.' },
] as const;
export const POEM_SOURCE = `Christina G. Rossetti, "A Christmas Carol", 1872 · public domain`;

/** A verse's lines as printed: every second line indented. */
export const verseLines = (text: string) => text.split('\n').map((line, index) => ({ text: line, indented: index % 2 === 1 }));

/** The footer's name for the verse shown: only the first and the last of the poem are shown. */
export const verseLabel = (index: number) => index === 0 ? 'First verse' : 'Last verse';
