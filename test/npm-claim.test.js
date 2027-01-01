// The release tools that ask npm for a package: `npm-check.mjs` and
// `npm-claim.mjs`, against a registry of the test's own and an `npm`
// (`fixtures/npm-claim/`) that only records what it is asked.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCOPE = '@knight-owl-llc/';
const NAME = `${SCOPE}pandoc-annotations`;
const TRUST = `trust github ${NAME} --file=publish.yml --repo=knight-owl-dev/prettier-plugin-pandoc --allow-publish --yes`;

const NPM = fileURLToPath(new URL('fixtures/npm-claim', import.meta.url));

const dir = mkdtempSync(join(tmpdir(), 'npm-claim-'));
const calls = join(dir, 'calls');

/**
 * Each package's latest version, '' where it was unpublished, or the status to
 * answer with.
 *
 * @type {Record<string, string | number>}
 */
let registry = {};

/** Whether the last question was one npm's cache doesn't answer. */
let uncached = false;

/**
 * Answers as npm's registry does for a package's name.
 *
 * @type {import('node:http').Server}
 */
const server = createServer((request, response) => {
  const url = new URL(request.url ?? '', 'http://registry');
  const found = registry[decodeURIComponent(url.pathname.slice(1))];
  uncached = url.searchParams.has('write');
  response.statusCode = typeof found === 'string' ? 200 : (found ?? 404);
  const body = found === '' ? {} : { 'dist-tags': { latest: found } };
  response.end(JSON.stringify(body));
});

before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
});

beforeEach(() => {
  registry = {};
  writeFileSync(calls, '');
});

after(() => {
  server.close();
  rmSync(dir, { recursive: true });
});

/**
 * Run a release tool.
 *
 * @param {string} tool
 * @param {string[]} args
 * @param {{input?: string, fail?: string, root?: string}} [options]
 * @returns {Promise<{status: number, out: string, npm: string[]}>}
 */
async function run(tool, args, { input = '', fail = '', root = '' } = {}) {
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL(`../tools/release/${tool}.mjs`, import.meta.url)),
      ...args,
    ],
    {
      env: {
        ...process.env,
        PATH: `${NPM}:${process.env.PATH}`,
        DIR: dir,
        NPM_CONFIG_REGISTRY: `http://127.0.0.1:${address.port}`,
        FAIL: fail,
        ...(root && { ROOT: root }),
      },
    },
  );
  let out = '';
  child.stdout.on('data', (data) => (out += data));
  child.stderr.on('data', (data) => (out += data));
  child.stdin.end(input);
  const [status] = await once(child, 'close');
  const npm = readFileSync(calls, 'utf8').split('\n').filter(Boolean);
  return { status, out, npm };
}

test('the check names each package npm lacks, and how to claim it', async () => {
  registry = { [`${SCOPE}a`]: '1.0.0' };
  const { status, out } = await run('npm-check', ['a', 'pandoc-annotations']);
  assert.equal(status, 1);
  assert.match(out, /npm lacks @knight-owl-llc\/pandoc-annotations: run/);
  assert.match(out, /make npm-claim PACKAGE=pandoc-annotations/);
  assert.doesNotMatch(out, /lacks @knight-owl-llc\/a/);
});

test('the check passes where npm has them, and tells of a bare claim', async () => {
  registry = { [`${SCOPE}a`]: '1.0.0', [NAME]: '0.0.0' };
  const { status, out } = await run('npm-check', ['a', 'pandoc-annotations']);
  assert.equal(status, 0);
  assert.match(out, /pandoc-annotations isn't released yet: unless/);
  assert.ok(uncached);
});

test('the check asks for the packages here, unless told', async () => {
  const { status, out } = await run('npm-check', []);
  assert.equal(status, 1);
  assert.match(out, /lacks @knight-owl-llc\/pandoc-parser/);
});

test("a registry that is down isn't a missing package", async () => {
  registry = { [NAME]: 503 };
  for (const [tool, arg] of [
    ['npm-check', 'pandoc-annotations'],
    ['npm-claim', 'pandoc-annotations'],
  ]) {
    const { status, out, npm } = await run(tool, [arg]);
    assert.equal(status, 1);
    assert.match(out, /HTTP 503/);
    assert.doesNotMatch(out, /lacks/);
    assert.deepEqual(npm, []);
  }
});

test('an unpublished package is told apart', async () => {
  registry = { [NAME]: '' };
  const { status, out } = await run('npm-check', ['pandoc-annotations']);
  assert.equal(status, 1);
  assert.match(out, /pandoc-annotations was unpublished from npm/);
});

test('a claim checks the manifest before it asks npm for anything', async () => {
  const packages = join(dir, 'packages/new');
  mkdirSync(packages, { recursive: true });
  for (const [manifest, message] of /** @type {const} */ ([
    [{ name: 'new' }, /packages\/new is named new, not @knight-owl-llc\/new/],
    [{ name: `${SCOPE}new` }, /new has no `repository.url` on GitHub/],
    [
      { name: `${SCOPE}new`, repository: 'github:a/b' },
      /new has no `repository.url` on GitHub/,
    ],
  ])) {
    writeFileSync(join(packages, 'package.json'), JSON.stringify(manifest));
    const { status, out, npm } = await run('npm-claim', ['new'], { root: dir });
    assert.equal(status, 1);
    assert.match(out, message);
    assert.deepEqual(npm, []);
  }
});

test('a claim publishes a placeholder and trusts the workflow', async () => {
  const { status, out, npm } = await run('npm-claim', ['pandoc-annotations']);
  assert.equal(status, 0, out);
  assert.deepEqual(npm, ['login', 'publish --access=public', TRUST, 'logout']);
  const published = JSON.parse(readFileSync(join(dir, 'published'), 'utf8'));
  assert.deepEqual(
    [published.name, published.version, published.license],
    [NAME, '0.0.0', 'GPL-2.0-or-later'],
  );
});

test('a claim run again replaces the trusted publisher', async () => {
  registry = { [NAME]: '0.0.0' };
  const args = ['pandoc-annotations'];
  const named = await run('npm-claim', args, { input: 'abc-1\n' });
  assert.deepEqual(named.npm, [
    'login',
    `trust list ${NAME}`,
    `trust revoke ${NAME} --id=abc-1`,
    TRUST,
    'logout',
  ]);
  writeFileSync(calls, '');
  const none = await run('npm-claim', args, { input: '\n' });
  assert.deepEqual(none.npm, ['login', `trust list ${NAME}`, TRUST, 'logout']);
});

test('a claim stops before npm where there is nothing to claim', async () => {
  registry = { [NAME]: '0.9.0' };
  const released = await run('npm-claim', ['pandoc-annotations']);
  assert.match(released.out, /released already, at 0\.9\.0/);
  const unknown = await run('npm-claim', ['pandoc']);
  assert.match(unknown.out, /no package 'pandoc': one of pandoc-annotations/);
  assert.deepEqual(
    [released.status, unknown.status, ...released.npm, ...unknown.npm],
    [1, 1],
  );
});

test('a claim that fails to log out says so, and is done', async () => {
  const args = ['pandoc-annotations'];
  const { status, out } = await run('npm-claim', args, { fail: 'logout' });
  assert.equal(status, 0);
  assert.match(out, /npm logout failed: revoke the login token/);
  assert.match(out, /pandoc-annotations is claimed/);
});

test('a claim stops at the step that fails, and logs out', async () => {
  const args = ['pandoc-annotations'];
  const { status, out, npm } = await run('npm-claim', args, {
    fail: 'publish',
  });
  assert.equal(status, 1);
  assert.match(
    out,
    /ERROR: npm publish failed: the claim isn't finished, run it again/,
  );
  assert.deepEqual(npm, ['login', 'publish --access=public', 'logout']);
});
