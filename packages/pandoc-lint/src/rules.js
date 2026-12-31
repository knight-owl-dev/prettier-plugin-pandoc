// The rules: each message Pandoc's reader logs, as a diagnostic, and each
// misread (`misreads.js`). Rule ids are the types in kebab case; Pandoc's
// INFO messages are `info`, off unless asked for.

/** @typedef {import('./openers.js').Repair} Repair */

/**
 * What a rule reads a message against: where an offset is, as
 * `path:line:column`; the source's text between two offsets; and the
 * read's reference definitions and AST, for the place a duplicate repeats;
 * which template it is, read on its own, a span's one paragraph; whether
 * its lines are not the file's, every place in it at its start; and
 * Markdown as the file writes it, for a remedy to quote.
 *
 * @typedef {object} Read
 * @property {(offset: number) => string} where
 * @property {(start: number, end: number) => string} slice
 * @property {{start: number, end: number, label: [number, number]}[]} definitions
 * @property {(id: string, before: number) => {start: number, end: number} | null} firstWithId
 * @property {(label: string) => string} toKey
 * @property {'body' | 'span' | undefined} template
 * @property {boolean} pinned
 * @property {(markdown: string) => string} written
 */

/**
 * What each type of message has beside where it is: one Pandoc logs, or the
 * linter's own.
 *
 * @typedef {object} Fields
 * @property {{}} NotUTF8Encoded
 * @property {{}} UnclosedDiv
 * @property {{contents: string}} DuplicateLinkReference What is defined again.
 * @property {{contents: string}} DuplicateNoteReference
 * @property {{key: string}} NoteDefinedButNotUsed The note's label.
 * @property {{contents: string}} DuplicateIdentifier
 * @property {{message: string, file?: string, into?: string}} PandocParseError
 *   Why Pandoc fails to read, or the file whose raw TeX runs on into another.
 * @property {{name: string}} MacroAlreadyDefined A macro's name has its
 *   backslash, an environment's none.
 * @property {{contents: string}} UndefinedToggle
 * @property {{contents: string}} ParsingUnescaped The character.
 * @property {{}} SkippedContent
 * @property {{block: string, escaped: string}} BlockInParagraph The block a
 *   paragraph swallows, `div fence`, and its marker, written as text.
 * @property {{escaped: string, first: boolean, repair: Repair}} DivOpenerAsText
 *   An opening fence, written as text; whether its line starts the paragraph;
 *   and the line that was meant.
 * @property {{name: string, escaped: string, repair: Repair | null}} DivOpenerAsClass
 *   The class Pandoc reads; the fence, written as text; and the line that was
 *   meant, null where unknown.
 * @property {{colons: number, opener: {colons: number, start: number, end: number}}} DivFenceLength
 *   A closing fence's length, and the fence it closes.
 * @property {{label: string, kind: 'link' | 'image'}} UndefinedReference
 * @property {{label: string}} UndefinedNote
 * @property {{kind: 'yaml' | 'title'}} MetadataInMarkdown
 */

/**
 * A message of type `T`: its span, and the fields its type has.
 *
 * @template {keyof Fields} T
 * @typedef {{type: T, start: number, end: number} & Fields[T]} MessageOf
 */

/**
 * What a rule reports, a message Pandoc logs or the linter's own.
 *
 * @typedef {{[T in keyof Fields]: MessageOf<T>}[keyof Fields]} Message
 */

/**
 * A rule: its id and severity, and the callouts of a message. An empty callout
 * is left out.
 *
 * @template {keyof Fields} [T=keyof Fields]
 * @typedef {object} Rule
 * @property {string} rule
 * @property {'error' | 'warn' | 'info'} severity
 * @property {'error' | 'warn' | 'info'} [spanSeverity] In a span's template.
 * @property {(msg: MessageOf<T>, read: Read) => import('./index.js').Callouts} callouts
 */

/**
 * Where a reference or note is defined: a template, read alone, holds its own,
 * after a blank line, as a paragraph runs on to one.
 *
 * @param {Read} read
 * @param {string} definition How it is written.
 * @returns {{remedy: string, see?: string}}
 */
const defineIn = (read, definition) =>
  read.template
    ? {
        remedy: `Define it in the template: a blank line, then ${read.written(definition)}.`,
        see: 'https://keystone.knight-owl.dev/shortcuts/writing-shortcuts/#how-a-template-is-read',
      }
    : { remedy: `Define it, as ${definition}, in any file of the manuscript.` };

/**
 * The remedy for a block in a span template, which holds one paragraph.
 *
 * @param {Read} read
 * @param {string} escaped Its marker, written as text.
 * @returns {string}
 */
const escapeInSpan = (read, escaped) =>
  `A span is one paragraph: write ${read.written(escaped)} instead.`;

/**
 * The remedy for a block read as paragraph text: `remedy`, or its marker
 * escaped where text is meant, as in a span's one paragraph.
 *
 * @param {Read} read
 * @param {string} remedy
 * @param {string} escaped
 * @returns {string}
 */
const orAsText = (read, remedy, escaped) =>
  read.template === 'span'
    ? escapeInSpan(read, escaped)
    : `${remedy}; if it is meant as text, write ${read.written(escaped)} instead.`;

// What to do about an opening line that can be read as more than one.
const UNCLEAR = {
  braces: 'close its braces after its last attribute',
  value:
    'put a value of more than one word in quotes, and spaces, not commas, between attributes',
  colon:
    "write each word with a colon as .class, #id or key=value, or in a value's quotes, with only spaces between attributes",
  lines:
    'close its braces after its last attribute, and write each word with a colon before that as .class, #id or key=value, with only spaces between attributes',
};

/**
 * What to do about an opening line: the one to write, and what becomes of an
 * indent and of the text after it.
 *
 * @param {Read} read
 * @param {Repair} repair
 * @returns {string}
 */
const mend = (read, { line, unclear, indented, trailing, closed }) =>
  [
    line === null
      ? UNCLEAR[unclear ?? 'braces']
      : `write ${read.written(line)}`,
    indented &&
      ' and line it and its closing fence up with the text around them',
    trailing && ' and move the text after it to the next line',
    closed && ', with the closing fence on a line of its own',
  ]
    .filter(Boolean)
    .join('');

/**
 * `text`, as a sentence starts.
 *
 * @param {string} text
 * @returns {string}
 */
const sentence = (text) => text[0].toUpperCase() + text.slice(1);

// Why a line that looks right isn't.
const NO_BREAK = 'Pandoc reads a no-break space as part of a word.';

// Why a class such as `2col` can't follow a dot, nor `a/b` a hash.
const MARKS =
  'A dot or a hash takes letters, digits, hyphens, underscores, colons and periods, and a dot a letter first.';

/**
 * Why Pandoc reads an opening line as text.
 *
 * @param {Repair} repair
 * @returns {string}
 */
function whyText({ byKey, trailing, noBreak }) {
  if (byKey && !trailing) return MARKS;
  if (noBreak) return NO_BREAK;
  return 'A div opens with no indent of its own, then one word after its colons, or .class, #id and key=value in one pair of braces, and nothing more.';
}

/**
 * Why Pandoc reads an opening line as the class `name`.
 *
 * @param {string} name
 * @param {Repair | null} repair
 * @returns {string}
 */
function whyClass(name, repair) {
  if (repair?.byKey) return MARKS;
  if (name.includes('\u00a0')) return NO_BREAK;
  return 'Without braces Pandoc can read, the word after the colons is the class, as written.';
}

/**
 * The remedy for an opening line read as a class; empty where none is known.
 *
 * @param {Read} read
 * @param {Repair | null} repair
 * @param {string} escaped
 * @returns {string}
 */
function asClass(read, repair, escaped) {
  if (read.template === 'span') return escapeInSpan(read, escaped);
  return repair === null ? '' : `${sentence(mend(read, repair))}.`;
}

// The characters TeX escapes with a backslash alone.
const ESCAPED = new Set('&#%$_{}');

/**
 * The place a span starts, and its first line, as an offender.
 *
 * @param {Read} read
 * @param {{start: number, end: number}} span
 * @returns {string}
 */
const offender = (read, { start, end }) =>
  `${read.where(start)}: ${read.slice(start, end).split('\n')[0]}`;

/**
 * Each rule, by the type of message it reports: Pandoc's, or the linter's own.
 *
 * @type {{[T in keyof Fields]: Rule<T>}}
 */
export const RULES = {
  NotUTF8Encoded: {
    rule: 'not-utf8-encoded',
    severity: 'warn',
    callouts: () => ({
      problem: 'file is not UTF-8',
      effect: 'Pandoc reads it as Latin-1, a character for each byte.',
      remedy: 'Save it as UTF-8.',
    }),
  },
  UnclosedDiv: {
    rule: 'unclosed-div',
    severity: 'warn',
    callouts: (msg, read) => ({
      problem: 'div is never closed',
      effect: read.pinned
        ? 'Pandoc closes it where its template ends.'
        : `Pandoc closes it at ${read.where(msg.end)}.`,
      remedy: read.slice(msg.start, msg.start + 1).startsWith('<')
        ? 'Close it with </div>.'
        : 'Close it with a line of :::.',
    }),
  },
  DuplicateLinkReference: {
    rule: 'duplicate-link-reference',
    severity: 'warn',
    callouts: (msg, read) => {
      const key = read.toKey(msg.contents);
      const first = read.definitions.find(
        (d) =>
          d.start < msg.start &&
          read.toKey(read.slice(...d.label).replace(/:$/, '')) === key,
      );
      return {
        problem: `link reference ${msg.contents} is defined again`,
        offenders: first ? [offender(read, first)] : [],
        effect: 'Links use the last definition.',
      };
    },
  },
  DuplicateNoteReference: {
    rule: 'duplicate-note-reference',
    severity: 'warn',
    callouts: (msg) => ({
      problem: `note [^${msg.contents}] is defined again`,
      effect: 'The note reads the last definition.',
    }),
  },
  NoteDefinedButNotUsed: {
    rule: 'note-defined-but-not-used',
    severity: 'warn',
    callouts: (msg) => ({
      problem: `note [^${msg.key}] is defined but never used`,
      effect: 'Pandoc leaves it out of the document.',
    }),
  },
  DuplicateIdentifier: {
    rule: 'duplicate-identifier',
    severity: 'warn',
    callouts: (msg, read) => {
      const first = read.firstWithId(msg.contents, msg.start);
      return {
        problem: `identifier #${msg.contents} is used again`,
        offenders: first ? [offender(read, first)] : [],
        because:
          'An identifier names one element: a link to it cannot tell the two apart.',
      };
    },
  },
  PandocParseError: {
    rule: 'pandoc-parse-error',
    severity: 'error',
    callouts: (msg) =>
      msg.into === undefined
        ? {
            problem: msg.message.replace(/^Error parsing YAML metadata: /, ''),
            effect: 'Pandoc fails to read the manuscript.',
          }
        : {
            problem: `raw TeX runs on into ${msg.into} again`,
            because:
              'Pandoc tells positions apart by file name, which puts the end of the TeX before its start.',
            effect: 'Pandoc fails to read the manuscript.',
            remedy: `End the TeX in ${msg.file}.`,
          },
  },
  MacroAlreadyDefined: {
    rule: 'macro-already-defined',
    severity: 'warn',
    callouts: (msg, read) => {
      const macro = msg.name.startsWith('\\');
      return {
        problem: `${macro ? 'macro' : 'environment'} ${msg.name.trim()} is defined again`,
        effect: 'Pandoc keeps the first definition.',
        remedy: `Use ${read.written(`\\${macro ? 'renewcommand' : 'renewenvironment'}`)} to replace it.`,
      };
    },
  },
  UndefinedToggle: {
    rule: 'undefined-toggle',
    severity: 'warn',
    callouts: (msg, read) => ({
      problem: `toggle ${msg.contents} is not defined`,
      effect: 'Pandoc reads neither branch.',
      remedy: `Define it first with ${read.written(`\\newtoggle{${msg.contents}}`)}.`,
    }),
  },
  ParsingUnescaped: {
    rule: 'parsing-unescaped',
    severity: 'info',
    callouts: (msg, read) => ({
      problem: `${msg.contents} in raw TeX is not escaped`,
      effect: 'Pandoc reads it as text.',
      remedy: ESCAPED.has(msg.contents)
        ? `Escape it as ${read.written(`\\${msg.contents}`)}.`
        : '',
    }),
  },
  SkippedContent: {
    rule: 'skipped-content',
    severity: 'info',
    callouts: () => ({
      problem: 'raw TeX is skipped',
      effect: 'Pandoc leaves it out of the document.',
    }),
  },
  BlockInParagraph: {
    rule: 'block-in-paragraph',
    severity: 'error',
    // A span holds no blocks: the line is text, one edit from a block.
    spanSeverity: 'warn',
    callouts: (msg, read) => ({
      problem: `${msg.block} is read as paragraph text`,
      because: `A paragraph runs on to the next blank line: a ${msg.block} on the line after its text is part of it.`,
      remedy: orAsText(read, 'Put a blank line before it', msg.escaped),
    }),
  },
  DivOpenerAsText: {
    rule: 'div-opener-as-text',
    severity: 'error',
    // As a block in a paragraph is.
    spanSeverity: 'warn',
    callouts: ({ escaped, first, repair }, read) => ({
      problem: 'div fence is read as text',
      because: whyText(repair),
      remedy: orAsText(
        read,
        first
          ? sentence(mend(read, repair))
          : `Put a blank line before it and ${mend(read, repair)}`,
        escaped,
      ),
    }),
  },
  DivOpenerAsClass: {
    rule: 'div-opener-as-class',
    severity: 'warn',
    callouts: ({ name, escaped, repair }, read) => ({
      problem: `div's class is read as ${name}`,
      because: whyClass(name, repair),
      remedy: asClass(read, repair, escaped),
    }),
  },
  DivFenceLength: {
    rule: 'div-fence-length',
    severity: 'warn',
    callouts: (msg, read) => ({
      problem: `closing fence ${':'.repeat(msg.colons)} closes a div opened with ${':'.repeat(msg.opener.colons)}`,
      offenders: [offender(read, msg.opener)],
      because:
        'Any fence of three colons or more closes the innermost open div: its length pairs it with no opener.',
      remedy: 'Make each closing fence as long as its opener.',
    }),
  },
  UndefinedReference: {
    rule: 'undefined-reference',
    severity: 'warn',
    callouts: (msg, read) => ({
      problem: `reference ${msg.label} is not defined`,
      effect: `Pandoc prints the ${msg.kind} as text, brackets and all.`,
      ...defineIn(read, `${msg.label}: followed by its target`),
    }),
  },
  UndefinedNote: {
    rule: 'undefined-note',
    severity: 'warn',
    callouts: (msg, read) => ({
      problem: `note [^${msg.label}] is not defined`,
      effect: 'Pandoc prints the reference as text, brackets and all.',
      ...defineIn(read, `[^${msg.label}]: followed by its text`),
    }),
  },
  MetadataInMarkdown: {
    rule: 'metadata-in-markdown',
    severity: 'error',
    callouts: (msg) => ({
      problem: `${msg.kind === 'title' ? 'a title block' : 'a YAML metadata block'} is in the Markdown`,
      because: 'The project keeps its metadata out of the manuscript.',
      remedy:
        "Move its fields to the project's metadata file and delete the block.",
    }),
  },
};
