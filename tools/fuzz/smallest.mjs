// A failing case cut down to the smallest document that fails the same way:
// lines dropped, then words, then characters, while it does.

/** @typedef {import('./cases.mjs').Case} Case */
/** @typedef {import('./checks/verdict.mjs').Failure} Failure */

// What is dropped: lines and words, each with the break or space after it, and
// characters.
const SPLITS = [/(?<=\n)/, /(?<=[ \n])/, /(?:)/u];

/**
 * The smallest document that fails as the case does, and how; null where the case
 * no longer fails. A crash elsewhere is another failure.
 *
 * @param {Case & {kind: string}} found
 * @param {(c: Case) => Promise<Failure[]>} failuresOf
 * @returns {Promise<{doc: string, failure: Failure} | null>}
 */
export async function smallest(found, failuresOf) {
  /**
   * How `doc` fails in the case's kind, and at `place` where one is given.
   *
   * @param {string} doc
   * @param {string} [place]
   * @returns {Promise<Failure | undefined>}
   */
  const failing = async (doc, place) =>
    (await failuresOf({ ...found, doc })).find(
      (f) => f.kind === found.kind && (place ?? f.place) === f.place,
    );
  const first = await failing(found.doc);
  if (first === undefined) return null;
  let smaller = { doc: found.doc, failure: first };
  for (let before = ''; before !== smaller.doc; ) {
    before = smaller.doc;
    for (const split of SPLITS) {
      smaller = await dropped(smaller, split, (doc) =>
        failing(doc, first.place),
      );
    }
  }
  return smaller;
}

/**
 * A failing document with each of its pieces dropped in turn, while one still
 * fails.
 *
 * @param {{doc: string, failure: Failure}} from
 * @param {RegExp} split
 * @param {(doc: string) => Promise<Failure | undefined>} failing
 * @returns {Promise<{doc: string, failure: Failure}>}
 */
async function dropped(from, split, failing) {
  let pieces = from.doc.split(split);
  let { failure } = from;
  for (let k = 0; k < pieces.length; ) {
    const fewer = pieces.toSpliced(k, 1);
    const still = await failing(fewer.join(''));
    if (still === undefined) k++;
    else [pieces, failure] = [fewer, still];
  }
  return { doc: pieces.join(''), failure };
}
