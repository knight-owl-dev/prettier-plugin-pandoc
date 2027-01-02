// Random pieces of real documents, for text no fragment list thinks of. `r` is
// `random()` from `../cases.mjs`: a seed draws the same ones.

/** @typedef {import('../cases.mjs').Random} Random */

// Lines put into a piece: what opens a block, or closes one.
const LINES = [
  '::: a {b=c}',
  '::: {.note} T',
  ':::',
  '# h',
  '> q',
  '- i',
  '```',
  '<div>',
  '</div>',
  'x^[t',
  'q]',
  '[^1]: n',
  '',
];

/**
 * Some 25 lines of one of `documents`, a few of them dropped, indented or put in.
 *
 * @param {string[]} documents
 * @param {Random} r
 * @returns {{doc: string}}
 */
export function piece(documents, { below, pick }) {
  const document = pick(documents).split('\n');
  const from = below(document.length);
  const lines = document.slice(from, from + 25);
  for (let k = 0; k < 4; k++) {
    const at = below(lines.length);
    const edits = [
      () => lines.splice(at, 1),
      () => lines.splice(at, 0, pick(LINES)),
      () => lines.splice(at, 1, ' '.repeat(below(4)) + (lines[at] ?? '')),
    ];
    pick(edits)();
  }
  return { doc: lines.join('\n') };
}
