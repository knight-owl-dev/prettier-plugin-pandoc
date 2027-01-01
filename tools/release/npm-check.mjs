// Whether npm has every package: trusted publishing can't create one, so a
// release that adds a package would fail at its last step.
//
//   node tools/release/npm-check.mjs [folder ...]
//
// The folders are those in `packages/`, unless given: a release gives `main`'s.

import { folders, isPlaceholder, latestOf, nameOf, run } from './registry.mjs';

await run(async () => {
  const given = process.argv.slice(2);
  const packages = given.length > 0 ? given : folders();
  const versions = await Promise.all(packages.map((p) => latestOf(nameOf(p))));
  let missing = 0;
  for (const [i, folder] of packages.entries()) {
    const version = versions[i];
    const claim = `make npm-claim PACKAGE=${folder}`;
    if (version === null) {
      missing++;
      console.error(`npm lacks ${nameOf(folder)}: run \`${claim}\``);
    } else if (isPlaceholder(version)) {
      console.error(
        `${nameOf(folder)} isn't released yet: unless its claim finished in the last 2 days, run \`${claim}\` again`,
      );
    }
  }
  if (missing > 0)
    throw new Error(`${missing} of ${packages.length} not on npm`);
  console.log(`npm has the ${packages.length} packages`);
});
