// The command line: how the editor is to be spoken to.

import { parseArgs } from 'node:util';

const USAGE = `usage: pandoc-language-server [--stdio | --node-ipc | --socket=PORT | --pipe=NAME] [--clientProcessId=ID]
       pandoc-language-server --version`;

/** The ways to speak to an editor, one to a run. */
const TRANSPORTS = /** @type {const} */ ([
  'stdio',
  'node-ipc',
  'socket',
  'pipe',
]);

/**
 * How Node is to split the command line: the protocol library's own options, and
 * ours. An editor's client adds `--clientProcessId` itself.
 *
 * @satisfies {import('node:util').ParseArgsConfig}
 */
const CONFIG = {
  options: {
    stdio: { type: 'boolean' },
    'node-ipc': { type: 'boolean' },
    socket: { type: 'string' },
    pipe: { type: 'string' },
    clientProcessId: { type: 'string' },
    version: { type: 'boolean' },
  },
};

/** What is wrong with a command line, and how one is written. */
export class UsageError extends Error {
  /**
   * The error of `problem`.
   *
   * @param {string} problem
   */
  constructor(problem) {
    super(`${problem}\n${USAGE}`);
  }
}

/**
 * What the command line `args` asks for: the version, or a server, whose
 * `transport` is the option to add where it names none. The protocol library
 * reads the rest itself. A `UsageError` where an option is wrong.
 *
 * @param {string[]} args
 * @returns {{version: true} | {version: false, transport: string[]}}
 */
export function parse(args) {
  const { values } = split(args);
  if (values.version) return { version: true };
  const named = TRANSPORTS.filter((name) => values[name] !== undefined);
  if (named.length > 1) {
    throw new UsageError(`--${named.join(' and --')} exclude each other`);
  }
  if (values.socket !== undefined && !/^[1-9][0-9]*$/.test(values.socket)) {
    throw new UsageError(`--socket is a port: ${values.socket}`);
  }
  if (values.pipe === '') throw new UsageError('--pipe needs a value');
  return { version: false, transport: named.length === 0 ? ['--stdio'] : [] };
}

/**
 * A command line as Node splits it.
 *
 * @param {string[]} args
 * @returns {ReturnType<typeof parseArgs<typeof CONFIG>>}
 */
function split(args) {
  try {
    return parseArgs({ args, ...CONFIG });
  } catch (e) {
    const { code, message } = /** @type {NodeJS.ErrnoException} */ (e);
    if (code?.startsWith('ERR_PARSE_ARGS_')) throw new UsageError(message);
    throw e;
  }
}
