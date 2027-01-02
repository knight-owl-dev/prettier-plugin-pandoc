// Which findings are hidden: those of a file the config excludes, and those in the
// part of a file that its own comments turn off.

import { readComments } from '@knight-owl-llc/pandoc-annotations';
import { PandocParseError, toSources } from '@knight-owl-llc/pandoc-parser';
import { isExcluded } from './exclude.js';

/** @typedef {import('@knight-owl-llc/pandoc-annotations').Comment} Comment */

const TAG = '@pandoc-ls';
// On a line of its own, as an annotation's tags are.
const SWITCH = /^\s*@pandoc-ls\s+(off|on)\s*$/;

/**
 * A line of a comment that turns findings off or on, and where it is.
 *
 * @typedef {{turnsOn: boolean, at: number}} Switch
 */

/** @typedef {{path: string, text: string}} File Its path is from the project's root. */

/**
 * For each of a manuscript's files, which offsets in it have their findings hidden.
 *
 * @param {File[]} files
 * @param {string[]} exclude
 * @returns {((offset: number) => boolean)[]}
 */
export function hiddenIn(files, exclude) {
  const switches = switchesIn(files);
  return files.map(({ path }, k) => {
    if (isExcluded(path, exclude)) return () => true;
    return (offset) =>
      switches[k].findLast(({ at }) => at <= offset)?.turnsOn === false;
  });
}

/**
 * The switches in each of a manuscript's files, in the order written.
 *
 * @param {File[]} files
 * @returns {Switch[][]}
 */
function switchesIn(files) {
  // Few manuscripts name the tag, and only they are read once more.
  if (!files.some(({ text }) => text.includes(TAG))) return files.map(() => []);
  // As one: a note's contents are in the document where the note is used, in
  // another file maybe.
  const { text, sources } = toSources(files);
  const all = commentsIn(text)
    .flatMap(switchesOf)
    .sort((a, b) => a.at - b.at);
  return sources.map(({ at: start }, k) => {
    const end = sources[k + 1]?.at ?? Number.POSITIVE_INFINITY;
    return all
      .filter(({ at }) => at >= start && at < end)
      .map(({ turnsOn, at }) => ({ turnsOn, at: at - start }));
  });
}

/**
 * The switches in one comment.
 *
 * @param {Comment} comment
 * @returns {Switch[]}
 */
const switchesOf = ({ lines, at }) =>
  lines.flatMap((line) => {
    const [, state] = line.text.match(SWITCH) ?? [];
    return state ? [{ turnsOn: state === 'on', at: at ?? line.at }] : [];
  });

/**
 * The comments in Markdown; none where Pandoc can't read it, which is a finding of
 * its own.
 *
 * @param {string} text
 * @returns {Comment[]}
 */
function commentsIn(text) {
  try {
    return readComments(text);
  } catch (e) {
    if (e instanceof PandocParseError) return [];
    throw e;
  }
}
