// The plugin's check: Pandoc reads its output as it read the source, soft breaks
// as spaces, and a second format changes nothing. It may refuse only what Pandoc
// refuses.

import * as prettier from 'prettier';
import { comparable, nativeCli, readCli } from '../../lib/pandoc.mjs';
import { Refusal } from '../subject.mjs';
import { failed } from './verdict.mjs';

/** @typedef {import('./verdict.mjs').Failure} Failure */

/**
 * What the plugin made of a case: `texts` are the source and its output, or the
 * text it refused, either of them, twice where that is the source; `twice` is the
 * output formatted again, null where it refused.
 *
 * @typedef {{texts: [string, string], twice: string | null}} Made
 */

/**
 * The check of `printer`.
 *
 * @param {import('../subject.mjs').Printer} printer
 * @returns {Promise<import('./verdict.mjs').Check<Made>>}
 */
export async function printCheck(printer) {
  const samples = await sampleLanguages();
  return {
    async run(c) {
      try {
        const once = await printer.format(c.doc, c);
        return { texts: [c.doc, once], twice: await printer.format(once, c) };
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        return { texts: [c.doc, e.text], twice: null };
      }
    },

    judge(c, { texts: [source, output], twice }, [before, after]) {
      const formats = c.embeddedLanguageFormatting === 'auto';
      /**
       * What `comparable` ignores: how lines break, and samples prettier formats.
       *
       * @type {Parameters<typeof comparable>[1]}
       */
      const soft = {
        meta: true,
        soft: true,
        sample: (language) => formats && samples.has(language.toLowerCase()),
      };
      /**
       * `text` as the CLI reads it: Lua's read leaves tabs unexpanded.
       *
       * @param {string} text
       * @returns {string}
       */
      const cli = (text) => comparable(readCli(text, c), soft);
      if (twice === null && cli(output) !== 'ERROR') {
        return failed('refused', `refused ${JSON.stringify(output)}`);
      }
      /** @type {Failure[]} */
      const failures = [];
      const once = `once    ${JSON.stringify(output)}`;
      if (twice !== null && twice !== output) {
        const detail = `${once}\ntwice   ${JSON.stringify(twice)}`;
        failures.push({ kind: 'unstable', detail });
      }
      if (
        comparable(before.json, soft) !== comparable(after.json, soft) &&
        cli(source) !== cli(output)
      ) {
        const native = [source, output].map((text) => nativeCli(text, c));
        const detail = `${once}\npandoc  ${native[0]}\nafter   ${native[1]}`;
        failures.push({ kind: 'misread', detail });
      }
      return { failures, note: output === source ? undefined : 'changed' };
    },
  };
}

/**
 * The languages prettier formats a sample in, by name, alias or extension.
 *
 * @returns {Promise<Set<string>>}
 */
async function sampleLanguages() {
  const { languages } = await prettier.getSupportInfo();
  return new Set(
    languages.flatMap((l) => [
      l.name.toLowerCase(),
      ...(l.aliases ?? []),
      ...(l.extensions ?? []).map((e) => e.slice(1)),
    ]),
  );
}
