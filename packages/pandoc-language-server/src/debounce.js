// Work held back while what asks for it keeps asking.

/**
 * `run`, held until `delay` milliseconds pass with no further call for the same
 * key.
 *
 * @template K
 * @param {(key: K) => void} run
 * @param {number} delay
 * @returns {(key: K) => void}
 */
export function debounced(run, delay) {
  /** @type {Map<K, NodeJS.Timeout>} */
  const timers = new Map();
  return (key) => {
    clearTimeout(timers.get(key));
    const timer = setTimeout(() => {
      timers.delete(key);
      run(key);
    }, delay);
    timers.set(key, timer);
  };
}
