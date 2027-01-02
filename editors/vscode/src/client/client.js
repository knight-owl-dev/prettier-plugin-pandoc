// VS Code's side of the language server: which server, and which files it is told
// of.

import {
  CloseAction,
  LanguageClient,
  TransportKind,
} from 'vscode-languageclient/node';

// On disk: the config and the chapters are found from a file's path. A list of
// chapters is plain text, and so may a chapter be.
const DOCUMENTS = [
  { scheme: 'file', language: 'markdown' },
  { scheme: 'file', language: 'pandoc' },
  { scheme: 'file', language: 'plaintext' },
  { scheme: 'file', pattern: '**/.pandoc-ls.yaml' },
];

/**
 * The client of the server at `module`, run on the Node VS Code has. It brings back
 * a server that crashes, while `isCurrent` says that it is still the one in use.
 *
 * @param {string} module
 * @param {import('vscode').LogOutputChannel} log
 * @param {(client: LanguageClient) => boolean} isCurrent
 * @returns {LanguageClient}
 */
export function createClient(module, log, isCurrent) {
  const client = new LanguageClient(
    'pandoc',
    'Pandoc Language Tools',
    { module, transport: TransportKind.ipc },
    {
      documentSelector: DOCUMENTS,
      outputChannel: log,
      errorHandler: {
        error: (...args) => usual.error(...args),
        closed: () =>
          isCurrent(client)
            ? usual.closed()
            : { action: CloseAction.DoNotRestart, handled: true },
      },
    },
  );
  const usual = client.createDefaultErrorHandler();
  return client;
}
