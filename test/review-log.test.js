// The review log of a Pandoc bump: what a Haskell module defines, as
// `tools/lib/haskell.mjs` splits it, and the log edited in place.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { definitions } from '../tools/lib/haskell.mjs';
import {
  addChange,
  formatLog,
  OTHER,
  openReview,
} from '../tools/lib/review.mjs';

const SOURCE = `{-# LANGUAGE OverloadedStrings #-}
module M (f) where
import Data.Char (isSpace)

-- | A comment.
f :: Int -> Int
f' = '"' -- not a string
q = ['\\'','"'] -- nor is that
f x = go x {- a {- nested -} "comment
f y = none -- {-# INLINE g #-} -}
  where
    go = (+ 1)

{-# INLINE g #-}
g = "-- no comment {-"

(<|>) :: a -> a -> a
a <|> b = a --> b
x \`over\` (N y) = x
h x | x == 1 = 2

data T a = A | B
  deriving (Show)
newtype Monad m => N m = N { unN :: m () }
instance Show a =>  Show (N a) where
  show _ = ""
class (Monad m,
#if OLD
       Functor m)
#endif
      => C m
  where
  c :: m ()
data G where
  G :: Show a => A a -> G
`;

test('a module split into its top-level definitions', () => {
  assert.deepEqual(Object.fromEntries(definitions(SOURCE)), {
    f: 'f :: Int -> Int\nf x = go x\n  where\n    go = (+ 1)',
    import: 'import Data.Char (isSpace)',
    "f'": `f' = '"'`,
    q: `q = ['\\'','"']`,
    g: '{-# INLINE g #-}\ng = "-- no comment {-"',
    '<|>': '(<|>) :: a -> a -> a\na <|> b = a --> b',
    over: 'x `over` (N y) = x',
    h: 'h x | x == 1 = 2',
    T: 'data T a = A | B\n  deriving (Show)',
    N: 'newtype Monad m => N m = N { unN :: m () }',
    'instance Show a => Show (N a)':
      'instance Show a =>  Show (N a) where\n  show _ = ""',
    C: 'class (Monad m,\n#if OLD\n       Functor m)\n#endif\n      => C m\n  where\n  c :: m ()',
    G: 'data G where\n  G :: Show a => A a -> G',
  });
});

test('a comment left open is an error, not the end of the module', () => {
  assert.throws(() => definitions('f = 1 {- {- -}\ng = 2'), /left open/);
});

const dir = mkdtempSync(join(tmpdir(), 'review-log-'));
after(() => rmSync(dir, { recursive: true }));

test('a log run again keeps what the reviewer wrote', () => {
  const file = join(dir, 'review.yaml');
  const log = openReview(file, '1.0', '1.1');
  addChange(log, 'M', '<|>', 'changed', ['core.js:1', 'core.js:30']);
  addChange(log, 'M', 'null', 'added');
  const blank = formatLog(log);
  assert.match(blank, /port: \[core.js:1, core.js:30\]\n +verdict:\n +note:\n/);
  const judged = blank
    .replace('verdict:', 'verdict: behavior')
    .replace(
      'note:',
      'note: probed `a | b` # twice\n      decision: as it is (Owl)',
    )
    .replace('port: []', 'port: [folded.js:1]');
  writeFileSync(file, judged);

  const again = openReview(file, '1.0', '1.1');
  addChange(again, 'M', '<|>', 'changed', ['core.js:2']);
  addChange(again, 'M', 'null', 'added');
  addChange(again, OTHER, 'yaml', 'moved');
  assert.equal(
    formatLog(again),
    `${judged}  ${OTHER}:
    yaml:
      change: moved
      port: []
      verdict:
      note:
`,
  );
  assert.throws(() => openReview(file, '1.0', '1.2'), /not the review/);
  assert.throws(() => openReview(file, '1.1', '1.1'), /not the review/);
  assert.equal(openReview(file, null, '1.1').get('from'), '1.0');
  writeFileSync(file, 'from: "1.0"\nto: "1.1"\nto: "1.2"\n');
  assert.throws(() => openReview(file, '1.0', '1.1'), /unique/);
});

test('a port left blank is filled in, and one written is left alone', () => {
  const log = openReview(join(dir, 'places.yaml'), '1.0', '1.1');
  addChange(log, 'M', 'f', 'changed');
  addChange(log, 'M', 'f', 'changed', ['core.js:1']);
  log.addIn(['changes', 'M', 'f', 'port'], 'core.js:99');
  addChange(log, 'M', 'f', 'changed', ['core.js:3']);
  assert.match(formatLog(log), /port: \[core.js:1, core.js:99\]/);
});
