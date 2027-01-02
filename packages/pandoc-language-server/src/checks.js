// The checks there are, and the severity of each where a project gives none.

import { RULES } from '@knight-owl-llc/pandoc-lint';

/** @typedef {'error' | 'warning' | 'information' | 'hint' | 'off'} Severity */

/** @type {readonly Severity[]} */
export const SEVERITIES = ['error', 'warning', 'information', 'hint', 'off'];

/** @type {Record<'error' | 'warn' | 'info', Severity>} */
const OF_LINT = { error: 'error', warn: 'warning', info: 'off' };

// For a project that keeps its metadata elsewhere: any other may well have some.
const ON_REQUEST = ['metadata-in-markdown'];

/**
 * Each check's severity by default.
 *
 * @type {ReadonlyMap<string, Severity>}
 */
export const CHECKS = new Map(
  Object.values(RULES).map(({ rule, severity }) => [
    rule,
    ON_REQUEST.includes(rule) ? 'off' : OF_LINT[severity],
  ]),
);

/** The checks that find what stops Pandoc, which then reads no file. */
export const STOPS = new Set(
  Object.values(RULES).flatMap(({ rule, stops }) => (stops ? [rule] : [])),
);

/** Checks to come, which a project may name already. */
export const TO_COME = ['unknown-class'];
