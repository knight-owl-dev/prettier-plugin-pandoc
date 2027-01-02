// An editor of our own: a server in a process, spoken to over the protocol.

import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createMessageConnection,
  StreamMessageReader,
  StreamMessageWriter,
} from 'vscode-languageserver/node';

const CLI = fileURLToPath(new URL('../../src/cli.js', import.meta.url));

/**
 * What a test does as an editor with files in one folder, named by their paths
 * there, and what the server told it.
 *
 * @typedef {object} Editor
 * @property {{name: string, version?: string}} serverInfo
 * @property {{method: string}[]} registered What the server asked for.
 * @property {(path: string, text: string, languageId?: string) => void} open
 * @property {(uri: string, text: string) => void} openAt A document by its URI.
 * @property {(path: string, text: string) => void} type Put `text` in place of
 *   all there is.
 * @property {(path: string) => void} save Say that a file was saved.
 * @property {(path: string) => void} close
 * @property {(path: string) => void} touch Say that a file changed on disk.
 * @property {(path: string) => string[] | undefined} shown The checks or messages
 *   told of a file.
 * @property {(path: string, expected: string[], limit?: number) => Promise<void>} until
 *   Wait for `shown` to be `expected`; an error where it isn't in `limit`
 *   milliseconds.
 */

/**
 * An editor with a server of its own, both gone when `t` ends.
 *
 * @param {import('node:test').TestContext} t
 * @param {string} root
 * @param {{args?: string[], canWatch?: boolean}} [options] The server's
 *   arguments, and whether the editor agrees to watch files.
 * @returns {Promise<Editor>}
 */
export async function editorIn(
  t,
  root,
  { args = ['--stdio'], canWatch = true } = {},
) {
  const server = spawn(process.execPath, [CLI, ...args]);
  const connection = createMessageConnection(
    new StreamMessageReader(server.stdout),
    new StreamMessageWriter(server.stdin),
  );
  t.after(async () => {
    await connection.sendRequest('shutdown');
    await connection.sendNotification('exit');
    connection.dispose();
  });
  const uriOf = (path) => pathToFileURL(join(root, path)).href;
  /** @type {Map<string, string[]>} */
  const shown = new Map();
  let told = () => {};
  connection.onNotification(
    'textDocument/publishDiagnostics',
    ({ uri, diagnostics }) => {
      shown.set(
        uri,
        diagnostics.map((d) => d.code ?? d.message),
      );
      told();
    },
  );
  /** @type {{method: string}[]} */
  const registered = [];
  connection.onRequest('client/registerCapability', ({ registrations }) => {
    registered.push(...registrations);
    if (!canWatch) throw new Error('no');
  });
  connection.listen();
  const { serverInfo } = await connection.sendRequest('initialize', {
    processId: process.pid,
    rootUri: uriOf('.'),
    capabilities: {
      workspace: { didChangeWatchedFiles: { dynamicRegistration: true } },
    },
  });
  await connection.sendNotification('initialized', {});
  const notify = (method, params) =>
    connection.sendNotification(`textDocument/${method}`, params);
  const openAt = (uri, text, languageId = 'markdown') =>
    notify('didOpen', { textDocument: { uri, languageId, version: 1, text } });
  return {
    serverInfo,
    registered,
    open: (path, text, languageId) => openAt(uriOf(path), text, languageId),
    openAt,
    type: (path, text) =>
      notify('didChange', {
        textDocument: { uri: uriOf(path), version: 2 },
        contentChanges: [{ text }],
      }),
    save: (path) => notify('didSave', { textDocument: { uri: uriOf(path) } }),
    close: (path) => notify('didClose', { textDocument: { uri: uriOf(path) } }),
    touch: (path) =>
      connection.sendNotification('workspace/didChangeWatchedFiles', {
        changes: [{ uri: uriOf(path), type: 2 }],
      }),
    shown: (path) => shown.get(uriOf(path)),
    until: (path, expected, limit = 10_000) =>
      new Promise((resolve, reject) => {
        const now = () => JSON.stringify(shown.get(uriOf(path)));
        const wanted = JSON.stringify(expected);
        const late = setTimeout(
          () => reject(new Error(`${path}: ${now()}, not ${wanted}`)),
          limit,
        );
        told = () => {
          if (now() !== wanted) return;
          clearTimeout(late);
          resolve();
        };
        told();
      }),
  };
}
