// The extension as VS Code reads it, in `dist/vscode/`: its manifest and its page,
// with each grammar as the JSON file the manifest names. bundle.sh adds its code.
//
//   node tools/vscode/build.mjs

import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { GRAMMARS } from '../../editors/vscode/src/grammar/grammars.js';
import { ROOT } from '../lib/run.mjs';

const SOURCE = join(ROOT, 'editors/vscode');
const OUT = join(ROOT, 'dist/vscode');

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'syntaxes'), { recursive: true });
for (const file of ['README.md', 'icon.png']) {
  copyFileSync(join(SOURCE, file), join(OUT, file));
}
// `type` is for the source: VS Code for the Web takes no modules.
const { type, ...manifest } = JSON.parse(
  readFileSync(join(SOURCE, 'package.json'), 'utf8'),
);
writeFileSync(
  join(OUT, 'package.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
copyFileSync(join(ROOT, 'LICENSE'), join(OUT, 'LICENSE'));
for (const [name, { grammar }] of Object.entries(GRAMMARS)) {
  writeFileSync(
    join(OUT, 'syntaxes', `${name}.json`),
    `${JSON.stringify(grammar, null, 2)}\n`,
  );
}
