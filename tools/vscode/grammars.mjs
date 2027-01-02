// VS Code's own grammars, which the extension's tests color text with, as the
// release Dockerfile pins has them, with their licenses: an extension's
// `cgmanifest.json` has those of the projects its grammars come from.
//
//   node tools/vscode/grammars.mjs

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib/run.mjs';

const [, VERSION] =
  readFileSync(join(ROOT, 'tools/vscode/Dockerfile'), 'utf8').match(
    /^ARG VSCODE_ARM64=([^@]+)@/m,
  ) ?? [];
const SOURCE = `https://raw.githubusercontent.com/microsoft/vscode/${VERSION}`;
const FILES = [
  'LICENSE.txt',
  'extensions/markdown-basics/cgmanifest.json',
  'extensions/markdown-basics/syntaxes/markdown.tmLanguage.json',
  'extensions/html/cgmanifest.json',
  'extensions/html/syntaxes/html.tmLanguage.json',
  'extensions/html/syntaxes/html-derivative.tmLanguage.json',
  'extensions/latex/cgmanifest.json',
  'extensions/latex/syntaxes/LaTeX.tmLanguage.json',
  'extensions/latex/syntaxes/TeX.tmLanguage.json',
  'extensions/yaml/cgmanifest.json',
  'extensions/yaml/syntaxes/yaml.tmLanguage.json',
  'extensions/yaml/syntaxes/yaml-1.2.tmLanguage.json',
  'extensions/yaml/syntaxes/yaml-embedded.tmLanguage.json',
];
const OUT = join(ROOT, 'editors/vscode/test/grammar/vscode');

mkdirSync(OUT, { recursive: true });
await Promise.all(
  FILES.map(async (file) => {
    const response = await fetch(`${SOURCE}/${file}`);
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
    const name = file
      .replace(/^extensions\/(.*)\/cgmanifest/, '$1.cgmanifest')
      .replace(/^.*\//, '');
    writeFileSync(join(OUT, name), await response.text());
  }),
);
console.log(`VS Code ${VERSION}: ${FILES.length} files`);
