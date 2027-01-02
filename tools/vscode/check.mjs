// What the extension does in VS Code, which runs this inside itself: check.sh.

// cspell:ignore cmdline

import assert from 'node:assert/strict';
import fs, { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as vscode from 'vscode';

/**
 * The checks VS Code shows for a file, once they are `expected`; an error where
 * they never are.
 *
 * @param {import('vscode').Uri} uri
 * @param {string[]} expected
 * @returns {Promise<void>}
 */
async function until(uri, expected) {
  const shown = () =>
    vscode.languages
      .getDiagnostics(uri)
      .map(({ code }) => (typeof code === 'object' ? code.value : code));
  for (let wait = 0; wait < 100; wait++) {
    if (JSON.stringify(shown()) === JSON.stringify(expected)) return;
    await sleep(100);
  }
  assert.deepEqual(shown(), expected, uri.fsPath);
}

/**
 * The command line of a process; empty where it has ended since.
 *
 * @param {string} pid
 * @returns {string}
 */
function commandOf(pid) {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8');
  } catch {
    return '';
  }
}

/**
 * The language servers that run, by process.
 *
 * @returns {string[]}
 */
const servers = () =>
  readdirSync('/proc').filter(
    (name) => /^\d+$/.test(name) && commandOf(name).includes('server.cjs'),
  );

/**
 * Wait until one server runs, and give its process; an error where that never is.
 *
 * @returns {Promise<number>}
 */
async function oneServer() {
  for (let wait = 0; wait < 100 && servers().length !== 1; wait++) {
    await sleep(100);
  }
  const [only, ...others] = servers();
  assert.deepEqual(others, [], 'one server runs');
  return Number(only);
}

/**
 * Run the extension's command to restart the server.
 *
 * @returns {Thenable<unknown>}
 */
const restart = () => vscode.commands.executeCommand('pandoc.restartServer');

/**
 * Restart a server that is stuck, asking twice, as an author who sees nothing happen
 * does: one runs after.
 *
 * @returns {Promise<void>}
 */
async function restartStuck() {
  process.kill(await oneServer(), 'SIGSTOP');
  await Promise.all([restart(), restart()]);
  await oneServer();
}

/**
 * Restart a server that is being brought back from a crash.
 *
 * @param {number} held How long its client is kept, in milliseconds, from starting
 *   its process: it looks up the folder first, and has nothing to stop till then.
 * @returns {Promise<void>}
 */
async function restartCrashed(held) {
  const { lstat } = fs;
  // @ts-expect-error: the one form of it that the client uses.
  fs.lstat = (...args) => setTimeout(() => lstat(...args), held);
  process.kill(await oneServer(), 'SIGKILL');
  await sleep(20);
  fs.lstat = lstat;
  await restart();
}

/**
 * Open a chapter, break a link in it that another chapter uses, and mend it, the
 * server restarted in between.
 *
 * @returns {Promise<void>}
 */
export async function run() {
  // An error in starting is thrown here; VS Code would only log it.
  await vscode.extensions
    .getExtension('knight-owl-llc.pandoc-language-tools')
    ?.activate();
  const [{ uri }] = vscode.workspace.workspaceFolders ?? [];
  const one = vscode.Uri.file(join(uri.fsPath, 'one.md'));
  const two = vscode.Uri.file(join(uri.fsPath, 'two.md'));
  const editor = await vscode.window.showTextDocument(two);
  const label = new vscode.Range(2, 1, 2, 4);
  await editor.edit((edit) => edit.replace(label, 'mop'));
  await until(one, ['undefined-reference']);
  await restartStuck();
  await restartCrashed(0);
  await restartCrashed(500);
  // One too many may take a while to start, or to end.
  await sleep(3000);
  await oneServer();
  await until(one, ['undefined-reference']);
  await editor.edit((edit) => edit.replace(label, 'map'));
  await until(one, []);
  console.log(
    `extension-check: VS Code ${vscode.version}, findings come and go as typed`,
  );
}
