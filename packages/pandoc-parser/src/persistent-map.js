// An immutable map that shares structure between versions, as Haskell's
// `Data.Map` does: parser state holds it, a write makes a new version in
// O(log n), and backtracking restores the old one by reference.
//
// A hash array mapped trie: 32 slots a level, chosen by 5 bits of the key's
// hash at a time; keys whose hashes collide in full share a bucket.

const BITS = 5;
const WIDTH = 1 << BITS;
const MASK = WIDTH - 1;
const LEVELS = Math.ceil(32 / BITS);

/**
 * FNV-1a over the UTF-16 code units, 32 bits, unsigned.
 *
 * @see none: `Data.Map` orders its keys, and hashes none
 * @param {string} key
 * @returns {number}
 */
function hash(key) {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * What a slot holds: nothing, a `Leaf`, a bucket of leaves at the last level
 * or, above it, a child node.
 *
 * @template V
 * @typedef {undefined | Leaf<V> | Leaf<V>[] | TrieNode<V>} Slot
 */

/**
 * A level of the trie: `WIDTH` slots.
 *
 * @template V
 * @typedef {Slot<V>[]} TrieNode
 */

/**
 * A key and its value.
 *
 * @see none: the trie is the port's own
 * @template V
 */
class Leaf {
  /**
   * The leaf of `key`.
   *
   * @param {string} key
   * @param {V} value
   */
  constructor(key, value) {
    this.key = key;
    this.value = value;
  }
}

/**
 * Which of a node's slots a hash takes at `level`.
 *
 * @see none: the trie is the port's own
 * @param {number} h
 * @param {number} level From 0, the root's.
 * @returns {number}
 */
const slotOf = (h, level) => (h >>> (level * BITS)) & MASK;

/**
 * The leaf of `key` under `node`.
 *
 * @see none: stands in for `Data.Map`'s `lookup`
 * @template V
 * @param {TrieNode<V>} node
 * @param {string} key
 * @param {number} h The key's hash.
 * @param {number} level The node's.
 * @returns {Leaf<V> | undefined}
 */
function lookup(node, key, h, level) {
  const slot = node[slotOf(h, level)];
  if (slot === undefined) return undefined;
  if (slot instanceof Leaf) return slot.key === key ? slot : undefined;
  if (level === LEVELS - 1) {
    const bucket = /** @type {Leaf<V>[]} */ (slot);
    return bucket.find((leaf) => leaf.key === key);
  }
  return lookup(slot, key, h, level + 1);
}

/**
 * `node` with `leaf` set, copying only the path to it.
 *
 * @see none: stands in for `Data.Map`'s `insert`
 * @template V
 * @param {TrieNode<V>} node
 * @param {Leaf<V>} leaf
 * @param {number} h The hash of the leaf's key.
 * @param {number} level The node's.
 * @returns {TrieNode<V>}
 */
function insert(node, leaf, h, level) {
  const copy = node.slice();
  const i = slotOf(h, level);
  const slot = node[i];
  if (slot === undefined || (slot instanceof Leaf && slot.key === leaf.key)) {
    copy[i] = leaf;
  } else if (level === LEVELS - 1) {
    const bucket = /** @type {Leaf<V>[]} */ (
      slot instanceof Leaf ? [slot] : slot
    );
    copy[i] = [...bucket.filter((l) => l.key !== leaf.key), leaf];
  } else if (slot instanceof Leaf) {
    const child = insert(new Array(WIDTH), slot, hash(slot.key), level + 1);
    copy[i] = insert(child, leaf, h, level + 1);
  } else {
    copy[i] = insert(slot, leaf, h, level + 1);
  }
  return copy;
}

/**
 * An immutable map from strings: `set` returns a new map, the old one
 * unchanged.
 *
 * @see none: stands in for `Data.Map`
 * @template V
 */
export class PersistentMap {
  /**
   * An empty map, or the one a trie holds.
   *
   * @param {TrieNode<V>} [root]
   * @param {number} [size] How many keys `root` holds.
   */
  constructor(root = new Array(WIDTH), size = 0) {
    this.root = root;
    this.size = size;
  }

  /**
   * The value of `key`; `undefined` where it has none.
   *
   * @see none: stands in for `Data.Map`'s `lookup`
   * @param {string} key
   * @returns {V | undefined}
   */
  get(key) {
    return lookup(this.root, key, hash(key), 0)?.value;
  }

  /**
   * Whether `key` has a value.
   *
   * @see none: stands in for `Data.Map`'s `member`
   * @param {string} key
   * @returns {boolean}
   */
  has(key) {
    return lookup(this.root, key, hash(key), 0) !== undefined;
  }

  /**
   * This map with `key` set to `value`.
   *
   * @see none: stands in for `Data.Map`'s `insert`
   * @param {string} key
   * @param {V} value
   * @returns {PersistentMap<V>}
   */
  set(key, value) {
    const h = hash(key);
    const size = this.has(key) ? this.size : this.size + 1;
    return new PersistentMap(
      insert(this.root, new Leaf(key, value), h, 0),
      size,
    );
  }
}

/**
 * The empty map.
 *
 * @see none: stands in for `Data.Map`'s `empty`
 * @type {PersistentMap<never>}
 */
export const EMPTY_MAP = new PersistentMap();
