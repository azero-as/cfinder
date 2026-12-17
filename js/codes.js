// Pure functions for building, picking and parsing codes. No DOM, no storage,
// so they run the same in the browser and in `node --test`.

export const MIN_LENGTH = 1;
export const MAX_LENGTH = 8;
export const ALL_DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
export const ORDERS = ['random', 'up', 'down'];

/** Sorted, de-duplicated digit strings, keeping only 0-9. */
export function normalizeAllowed(digits) {
  return ALL_DIGITS.filter((d) => digits.map(String).includes(d));
}

/** How many different codes a lock with these settings has. */
export function spaceSize(length, allowed) {
  return allowed.length ** length;
}

/**
 * How many codes could still be the right one while a code is on screen. That
 * code is saved as tried the moment it is shown, but it is not ruled out yet,
 * so it counts too. Its chance of opening the lock is 1 in this number.
 */
export function codesInPlay(total, triedCount) {
  return total - triedCount + 1;
}

export function isValidCode(code, length, allowed) {
  return (
    typeof code === 'string' &&
    code.length === length &&
    [...code].every((c) => allowed.includes(c))
  );
}

/**
 * The code at position `index` when every code is listed in order, counting
 * in base `allowed.length` with the allowed digits as the symbols.
 */
export function codeFromIndex(index, length, allowed) {
  const base = allowed.length;
  const out = new Array(length);
  let rest = index;
  for (let i = length - 1; i >= 0; i--) {
    out[i] = allowed[rest % base];
    rest = Math.floor(rest / base);
  }
  return out.join('');
}

/**
 * A uniform random integer in [0, max). Draws again when the 32-bit value
 * falls in the top slice that does not divide evenly by `max`; a plain
 * modulo would make low numbers slightly more likely.
 */
export function randomInt(max) {
  const limit = Math.floor(2 ** 32 / max) * max;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % max;
  }
}

/**
 * A random code that is not in `tried`, or null when every code is tried.
 *
 * While fewer than half the codes are tried, guessing and re-guessing on a
 * hit needs under two guesses on average. Past half, guessing slows down as
 * the space fills, so it lists what is left and picks from that instead.
 * That only happens in small spaces: reaching half of a 4-digit lock is
 * 5,000 tries, of an 8-digit lock 50 million.
 */
export function pickNext(length, allowed, tried, rand = randomInt) {
  const total = spaceSize(length, allowed);
  if (tried.size >= total) return null;

  if (tried.size < total / 2) {
    for (;;) {
      const code = codeFromIndex(rand(total), length, allowed);
      if (!tried.has(code)) return code;
    }
  }

  const left = [];
  for (let i = 0; i < total; i++) {
    const code = codeFromIndex(i, length, allowed);
    if (!tried.has(code)) left.push(code);
  }
  return left.length ? left[rand(left.length)] : null;
}

/**
 * The lowest untried code when counting up, or the highest when counting
 * down; null when every code is tried. Codes tried out of turn, such as ones
 * added by hand, are skipped. It looks at most one code past the tried ones,
 * so it stays quick on 8-digit locks.
 */
export function pickInOrder(length, allowed, tried, order) {
  const total = spaceSize(length, allowed);
  if (tried.size >= total) return null;
  for (let n = 0; n < total; n++) {
    const code = codeFromIndex(order === 'down' ? total - 1 - n : n, length, allowed);
    if (!tried.has(code)) return code;
  }
  return null;
}

/**
 * Reads codes typed or pasted by a person: one per line, or separated by
 * commas or semicolons. Spaces, dashes and dots inside a code are ignored,
 * so "1 2 3 4" and "1-2-3-4" both read as 1234.
 * Returns the valid codes once each, in the order given, and the rejected
 * entries as typed.
 */
export function parseCodes(text, length, allowed) {
  const valid = [];
  const invalid = [];
  const seen = new Set();
  for (const raw of text.split(/[\n\r,;]+/)) {
    const entry = raw.trim();
    if (!entry) continue;
    const code = entry.replace(/[\s.\-]/g, '');
    if (!isValidCode(code, length, allowed)) {
      invalid.push(entry);
    } else if (!seen.has(code)) {
      seen.add(code);
      valid.push(code);
    }
  }
  return { valid, invalid };
}
