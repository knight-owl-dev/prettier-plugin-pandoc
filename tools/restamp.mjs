// Marks the port reviewed on the Pandoc the oracle runs: writes its release and
// sdist's sha256 into `upstream.json`, and packs the review's folder
// (`drift.mjs`) to attach. Refuses while an entry of its log has no verdict,
// one that is none of `VERDICTS`, or a divergence with no decision.
//
//   node tools/restamp.mjs

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { digest } from './lib/hackage.mjs';
import { PORT } from './lib/port.mjs';
import { openReview, reviewFile, VERDICTS } from './lib/review.mjs';
import { load } from './lib/run.mjs';

const { pandocVersion } = await load(
  'packages/pandoc-parser/test/helpers/oracle.js',
);
const RECORD = join(PORT, 'upstream.json');
const text = readFileSync(RECORD, 'utf8');
const from = JSON.parse(text).pandoc.release;
const release = pandocVersion();
const file = reviewFile(release);

/**
 * Say why the port can't be marked reviewed, and stop.
 *
 * @param {string} why
 * @returns {never}
 */
function refuse(why) {
  console.error(why);
  process.exit(1);
}

if (!existsSync(file)) refuse(`${file}: no review; run make pandoc-drift`);
// Run again once the record has moved, it packs what was corrected since.
const log = openReview(file, from === release ? null : from, release);
/** @type {{changes: import('./lib/review.mjs').Changes}} */
const { changes } = log.toJS();
const all = Object.entries(changes).flatMap(([module, its]) =>
  Object.entries(its).map(([name, change]) => ({ module, name, ...change })),
);
/**
 * What an entry still lacks; null for nothing.
 *
 * @param {import('./lib/review.mjs').Change} entry
 * @returns {string | null}
 */
const lacks = ({ verdict, decision }) => {
  if (!VERDICTS.includes(verdict ?? '')) return verdict ?? 'no verdict';
  return verdict === 'diverges' && !decision ? 'diverges, no decision' : null;
};
const open = all.filter((entry) => lacks(entry) !== null);
for (const entry of open) {
  console.error(`${entry.module}: ${entry.name}: ${lacks(entry)}`);
}
if (open.length > 0)
  refuse(`${open.length} of ${all.length} to judge: ${file}`);
const dir = dirname(file);
const archive = `${dir}-review.tgz`;
const paths = ['-C', dirname(dir), basename(dir)];
execFileSync('tar', ['-czf', archive, ...paths]);
// In place: the linter's layout is not `JSON.stringify`'s.
const sha256 = digest(`pandoc-${release}`);
const stamp = /("pandoc": \{\s*"release": ")[^"]*(",\s*"sha256": ")[^"]*/;
writeFileSync(RECORD, text.replace(stamp, `$1${release}$2${sha256}`));
console.log(`The port is reviewed on Pandoc ${release}. To attach: ${archive}`);
