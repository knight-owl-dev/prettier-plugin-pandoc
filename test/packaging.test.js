// The workspace's packaging rules: one version, each package's pin of another at
// it (tools/release/stamp.sh writes both) and the workspace's copy loaded; each
// listed after those it depends on, as publish.yml publishes them; each package's
// notices the root's, its tarball only its notices, manifest, README and sources,
// its entry points among them, and the files it alone has.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { folders } from '../tools/release/registry.mjs';

const SCOPE = '@knight-owl-llc/';
const PARSER = `${SCOPE}pandoc-parser`;
const FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];
const NOTICES = ['LICENSE', 'NOTICE.md'];
const PACKED = [...NOTICES, 'package.json'];
const PACKABLE = /^(LICENSE|NOTICE\.md|README\.md|package\.json|src\/.+)$/;
/**
 * What one package alone packs: the record of the Pandoc the parser follows, and
 * the annotations' spec.
 *
 * @type {Record<string, string[]>}
 */
const OWN = {
  [PARSER]: ['upstream.json'],
  [`${SCOPE}pandoc-annotations`]: ['SPEC.md'],
};
const ROOT = new URL('../', import.meta.url);

/**
 * A `package.json`, the fields the rules read.
 *
 * @typedef {object} Manifest
 * @property {string} name
 * @property {string} version
 * @property {string[]} [workspaces]
 * @property {string | Record<string, string>} [exports]
 * @property {string | Record<string, string>} [bin]
 * @property {Record<string, string>} [dependencies]
 * @property {Record<string, string>} [devDependencies]
 * @property {Record<string, string>} [peerDependencies]
 * @property {Record<string, string>} [optionalDependencies]
 */

/**
 * A file's text.
 *
 * @param {URL} url
 * @returns {string}
 */
const read = (url) => readFileSync(url, 'utf8');

/**
 * A `package.json`, read.
 *
 * @param {URL} url
 * @returns {Manifest}
 */
const json = (url) => JSON.parse(read(url));
const { workspaces = [] } = json(new URL('package.json', ROOT));
const packages = workspaces.map((dir) => {
  const url = new URL(`${dir}/package.json`, ROOT);
  return { dir, url, manifest: json(url) };
});
const parser = packages.find(({ manifest }) => manifest.name === PARSER);
assert.ok(parser, PARSER);
const { version } = parser.manifest;

/**
 * The files a package's `exports` and `bin` name, from its root.
 *
 * @param {Manifest} manifest
 * @returns {string[]}
 */
const entries = ({ exports, bin }) =>
  [exports, bin]
    .flatMap((field) =>
      typeof field === 'string' ? [field] : Object.values(field ?? {}),
    )
    .map((path) => path.replace(/^\.\//, ''));

/**
 * Each of our packages another depends on: the field that names it, its name and
 * the version.
 *
 * @param {{manifest: Manifest}} pkg
 * @returns {{field: string, name: string, pin: string}[]}
 */
const pins = ({ manifest }) =>
  FIELDS.flatMap((field) =>
    Object.entries(manifest[field] ?? {})
      .filter(([name]) => name.startsWith(SCOPE))
      .map(([name, pin]) => ({ field, name, pin })),
  );

test('a package is named for its folder, as the release tools have it', () => {
  for (const { dir, manifest } of packages) {
    assert.equal(
      `packages/${manifest.name}`,
      dir.replace('/', '/@knight-owl-llc/'),
    );
  }
});

test('each package is listed: a release checks the folders, and publishes the list', () => {
  const listed = workspaces.map((dir) => dir.replace('packages/', ''));
  assert.deepEqual(listed.sort(), folders());
});

test('a package is listed after those it depends on, as they are published', () => {
  const names = packages.map(({ manifest }) => manifest.name);
  for (const [k, pkg] of packages.entries()) {
    for (const { name } of pins(pkg)) {
      assert.ok(names.indexOf(name) < k, `${pkg.dir} before ${name}`);
    }
  }
});

test('the packages share one version', () => {
  for (const { dir, manifest } of packages) {
    assert.equal(manifest.version, version, dir);
  }
});

test("each pin of a package is the packages' version", () => {
  for (const pkg of packages) {
    for (const { field, name, pin } of pins(pkg)) {
      assert.equal(pin, version, `${pkg.dir} ${field} ${name}`);
    }
  }
});

for (const pkg of packages.filter((pkg) => pins(pkg).length > 0)) {
  test(`${pkg.dir} loads the workspace's packages`, () => {
    for (const { name } of pins(pkg)) {
      const { dir, manifest } =
        packages.find((p) => p.manifest.name === name) ?? assert.fail(name);
      const [entry] = entries(manifest);
      assert.equal(
        createRequire(pkg.url).resolve(name),
        fileURLToPath(new URL(`${dir}/${entry}`, ROOT)),
      );
    }
  });
}

for (const { dir } of packages) {
  test(`${dir} ships the root's notices`, () => {
    for (const file of NOTICES) {
      const same = readFileSync(new URL(`${dir}/${file}`, ROOT)).equals(
        readFileSync(new URL(file, ROOT)),
      );
      assert.ok(same, `${dir}/${file} is not the root's`);
    }
  });
}

test('each tarball packs its notices, manifest and sources, nothing else', () => {
  const packs = JSON.parse(
    execFileSync(
      'npm',
      ['pack', '--dry-run', '--json', '--workspaces', '--no-update-notifier'],
      { cwd: fileURLToPath(ROOT), encoding: 'utf8' },
    ),
  );
  const found = {};
  const clean = {};
  for (const { manifest } of packages) {
    const { name } = manifest;
    const { files = [] } = packs.find((pack) => pack.name === name) ?? {};
    const paths = files.map((f) => f.path);
    const own = OWN[name] ?? [];
    const required = [...PACKED, ...own, ...entries(manifest)];
    found[name] = {
      missing: required.filter((p) => !paths.includes(p)),
      stray: paths.filter((p) => !PACKABLE.test(p) && !own.includes(p)),
    };
    clean[name] = { missing: [], stray: [] };
  }
  assert.deepEqual(found, clean);
});
