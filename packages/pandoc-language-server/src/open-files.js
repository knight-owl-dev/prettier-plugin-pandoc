// The files an editor has open, by path. The protocol names them by URI, each
// editor's in a spelling of its own.

import { fileURLToPath, pathToFileURL } from 'node:url';

/** @typedef {import('vscode-languageserver-textdocument').TextDocument} TextDocument */
/** @typedef {import('vscode-languageserver/node').TextDocuments<TextDocument>} TextDocuments */

// What editors call Pandoc's Markdown.
const MARKDOWN = ['markdown', 'pandoc'];

/** A view of the documents open in an editor that are files. */
export class OpenFiles {
  /** @type {TextDocuments} */
  #documents;

  /**
   * Over the documents the protocol's library keeps.
   *
   * @param {TextDocuments} documents
   */
  constructor(documents) {
    this.#documents = documents;
  }

  /**
   * The open files now.
   *
   * @returns {{path: string, document: TextDocument}[]}
   */
  all() {
    return this.#documents.all().flatMap((document) => {
      const path = pathOf(document.uri);
      return path === null ? [] : [{ path, document }];
    });
  }

  /**
   * The paths of the open files in Markdown.
   *
   * @returns {string[]}
   */
  markdown() {
    return this.all()
      .filter(({ document }) => MARKDOWN.includes(document.languageId))
      .map(({ path }) => path);
  }

  /**
   * The text in the editor of the file at `path`; undefined where it isn't open.
   *
   * @param {string} path
   * @returns {string | undefined}
   */
  textAt(path) {
    return this.#at(path)?.getText();
  }

  /**
   * The URI of the file at `path`, as the editor spells it where it is open.
   *
   * @param {string} path
   * @returns {string}
   */
  uriOf(path) {
    return this.#at(path)?.uri ?? pathToFileURL(path).href;
  }

  /**
   * The document at `path`, where it is open.
   *
   * @param {string} path
   * @returns {TextDocument | undefined}
   */
  #at(path) {
    return this.all().find((file) => file.path === path)?.document;
  }
}

/**
 * The path of the file at `uri`; null for a document that is no file, or none on
 * this machine.
 *
 * @param {string} uri
 * @returns {string | null}
 */
export function pathOf(uri) {
  try {
    return fileURLToPath(uri);
  } catch {
    return null;
  }
}
