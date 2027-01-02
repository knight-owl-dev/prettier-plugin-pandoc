// The extension's entry: VS Code runs it when a Markdown file opens, or a folder
// with a config, and stops it when its window closes. The colors need none of it.

import { commands, window, workspace } from 'vscode';
import { Server } from './client/server.js';

/** @typedef {import('vscode').ExtensionContext} ExtensionContext */

/** @type {Server | undefined} */
let server;

/**
 * Start the language server, once the folder is trusted: its config says which files
 * are read.
 *
 * @param {ExtensionContext} context
 * @returns {Promise<void>}
 */
export async function activate(context) {
  const log = window.createOutputChannel('Pandoc Language Tools', {
    log: true,
  });
  const own = new Server(context.asAbsolutePath('server.cjs'), log);
  server = own;
  context.subscriptions.push(
    log,
    commands.registerCommand('pandoc.restartServer', async () => {
      if (workspace.isTrusted) await own.restart();
    }),
    workspace.onDidGrantWorkspaceTrust(() => own.start()),
  );
  if (workspace.isTrusted) await own.start();
}

/**
 * Stop it.
 *
 * @returns {Promise<void> | undefined}
 */
export function deactivate() {
  return server?.stop();
}
