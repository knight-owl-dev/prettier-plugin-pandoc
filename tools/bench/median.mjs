// What the benchmarks make of several times.

/**
 * The middle of `xs`, or halfway between the middle two; NaN of none.
 *
 * @param {number[]} xs
 * @returns {number}
 */
export function median(xs) {
  const sorted = xs.toSorted((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? sorted[half]
    : (sorted[half - 1] + sorted[half]) / 2;
}

/**
 * The range the median of all such times lies in, 19 times of 20: `xs` less as
 * many at each end as chance alone would put on one side of it. All of `xs`,
 * which is less sure, where they are under six.
 *
 * @param {number[]} xs
 * @returns {[number, number]}
 */
export function medianRange(xs) {
  const sorted = xs.toSorted((a, b) => a - b);
  const n = sorted.length;
  // The chance that `cut` of them or fewer lie below the median, each as likely
  // to lie above it: a binomial's tail.
  let cut = 0;
  let exactly = 0.5 ** n;
  let chance = exactly;
  while (chance + (exactly * (n - cut)) / (cut + 1) <= 0.025) {
    exactly *= (n - cut) / (cut + 1);
    chance += exactly;
    cut++;
  }
  return [sorted[cut] ?? Number.NaN, sorted[n - 1 - cut] ?? Number.NaN];
}
