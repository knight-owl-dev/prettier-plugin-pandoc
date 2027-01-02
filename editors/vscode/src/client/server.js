// The language server while VS Code has the extension on: started, started again when
// asked, and stopped.

import { State } from 'vscode-languageclient/node';
import { createClient } from './client.js';

/** The one server of a window. */
export class Server {
  /** @type {string} */
  #module;
  /** @type {import('vscode').LogOutputChannel} */
  #log;
  /** @type {ReturnType<typeof createClient> | undefined} */
  #client;
  /** @type {Promise<void> | undefined} */
  #restarting;

  /**
   * One not started yet.
   *
   * @param {string} module Its path.
   * @param {import('vscode').LogOutputChannel} log
   */
  constructor(module, log) {
    this.#module = module;
    this.#log = log;
  }

  /**
   * Start it.
   *
   * @returns {Promise<void>}
   */
  start() {
    this.#client = createClient(
      this.#module,
      this.#log,
      (client) => client === this.#client,
    );
    return this.#client.start();
  }

  /**
   * Stop it, if it still listens, and start another; once, where asked again
   * meanwhile.
   *
   * @returns {Promise<void>}
   */
  restart() {
    this.#restarting ??= this.#stopAndStart().finally(() => {
      this.#restarting = undefined;
    });
    return this.#restarting;
  }

  /**
   * Stop it.
   *
   * @returns {Promise<void>}
   */
  async stop() {
    await this.#client?.stop();
  }

  /**
   * Stop it and start another.
   *
   * @returns {Promise<void>}
   */
  async #stopAndStart() {
    const old = this.#client;
    if (old?.state === State.Starting) {
      // It can't be stopped until it has started, which it may never do.
      old
        .start()
        .then(() => old.stop())
        .catch(() => {});
    }
    // One that is stuck doesn't stop when asked; its process is ended for it.
    await this.stop().catch(() => {});
    await this.start();
  }
}
