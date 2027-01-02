// The server on a connection to an editor: what it can do, and when it checks a
// project again.

import {
  DidChangeWatchedFilesNotification,
  TextDocumentSyncKind,
  TextDocuments,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import manifest from '../package.json' with { type: 'json' };
import { debounced } from './debounce.js';
import { Reporter } from './findings/reporter.js';
import { OpenFiles, pathOf } from './open-files.js';
import { Projects } from './project/projects.js';

/** @typedef {import('vscode-languageserver/node').Connection} Connection */

// A pause in typing, in milliseconds. A long book takes up to half a second to
// check.
const PAUSE = 300;

// Folders too: one renamed may be all that is told of the files in it.
const WATCHED = '**/*';

/**
 * Serve the editor at the other end of `connection`.
 *
 * @param {Connection} connection
 * @returns {void}
 */
export function serve(connection) {
  const documents = new TextDocuments(TextDocument);
  const open = new OpenFiles(documents);
  const projects = new Projects(open);
  const reporter = new Reporter(projects, (path, diagnostics) => {
    connection.sendDiagnostics({ uri: open.uriOf(path), diagnostics });
  });
  const checkSoon = debounced(
    /** @param {string} root */
    (root) => orLog(connection, () => reporter.check(root)),
    PAUSE,
  );
  /** @param {{document: TextDocument}} event */
  const onEdit = ({ document }) => {
    const path = pathOf(document.uri);
    if (path === null) return;
    for (const root of projects.rootsOf(path)) checkSoon(root);
  };

  documents.onDidChangeContent(onEdit);
  documents.onDidClose(onEdit);
  // One saved in another encoding has changed on disk alone.
  documents.onDidSave(onEdit);
  connection.onDidChangeWatchedFiles(({ changes }) => {
    for (const path of changes.flatMap(({ uri }) => pathOf(uri) ?? [])) {
      for (const root of projects.rootsChangedBy(path)) checkSoon(root);
    }
  });
  introduce(connection);
  documents.listen(connection);
  connection.listen();
}

/**
 * Tell the editor what the server does, and ask it to watch the files on disk
 * where it can.
 *
 * @param {Connection} connection
 * @returns {void}
 */
function introduce(connection) {
  let canWatch = false;
  connection.onInitialize(({ capabilities }) => {
    const { didChangeWatchedFiles } = capabilities.workspace ?? {};
    canWatch = didChangeWatchedFiles?.dynamicRegistration === true;
    return {
      capabilities: {
        textDocumentSync: {
          openClose: true,
          change: TextDocumentSyncKind.Incremental,
          save: true,
        },
      },
      serverInfo: { name: manifest.name, version: manifest.version },
    };
  });
  connection.onInitialized(() => {
    if (!canWatch) return;
    connection.client
      .register(DidChangeWatchedFilesNotification.type, {
        watchers: [{ globPattern: WATCHED }],
      })
      // Refused, and logged by the library: what is typed is still checked.
      .catch(() => {});
  });
}

/**
 * Do `act`, or log what it throws: a bug, which the server outlives, as the next
 * change may not meet it.
 *
 * @param {Connection} connection
 * @param {() => void} act
 * @returns {void}
 */
function orLog(connection, act) {
  try {
    act();
  } catch (e) {
    connection.console.error(String(/** @type {Error} */ (e).stack));
  }
}
