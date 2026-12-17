import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { codesInPlay, parseCodes, pickInOrder, pickNext, randomInt, spaceSize } from '../js/codes.js';

/** Every code for these settings, lowest first, built independently of the app's code. */
function allCodes(length, allowed) {
  let codes = [''];
  for (let i = 0; i < length; i++) codes = codes.flatMap((c) => allowed.map((d) => c + d));
  return codes;
}

/**
 * Presses Next until no code is left, as a person would: each code shown
 * joins the tried ones. Fails on a repeat, or on more codes than the lock has.
 */
function pressUntilDone(pick, codeCount, tried = new Set()) {
  const shown = [];
  for (let code = pick(tried); code !== null; code = pick(tried)) {
    assert.ok(!tried.has(code), `${code} came up twice`);
    assert.ok(tried.size < codeCount, `${code} is more codes than the lock has`);
    tried.add(code);
    shown.push(code);
  }
  return shown;
}

const sorted = (codes) => codes.every((c, i) => i === 0 || codes[i - 1] < c);

describe('spaceSize', () => {
  it('WHEN sized, GIVEN 4 digits from 0-9, THEN 10,000', () => {
    assert.equal(spaceSize(4, ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']), 10_000);
  });
});

describe('codesInPlay', () => {
  for (const [name, tried, left] of [
    ['the first code is on screen', 1, 10_000],
    ['the 101st code is on screen', 101, 9_900],
    ['the last code is on screen', 10_000, 1],
  ]) {
    it(`WHEN counted, GIVEN 10,000 codes and ${name}, THEN ${left} could still be right`, () => {
      assert.equal(codesInPlay(10_000, tried), left);
    });
  }
});

describe('pickNext', () => {
  const allowed = ['1', '5', '9'];
  const random = (tried) => pickNext(4, allowed, tried);

  it('WHEN pressed until it stops, GIVEN only 1, 5 and 9 allowed, THEN every code of those digits comes once, then nothing', () => {
    const shown = pressUntilDone(random, 81);
    assert.deepEqual([...shown].sort(), allCodes(4, allowed));
  });

  it('WHEN pressed until it stops, THEN the codes come in no set order, before and after half are tried', () => {
    const shown = pressUntilDone(random, 81);
    for (const part of [shown.slice(0, 41), shown.slice(41)]) {
      assert.ok(!sorted(part) && !sorted([...part].reverse()), `in order: ${part.join(' ')}`);
    }
  });
});

describe('randomInt', () => {
  it('WHEN drawn many times, GIVEN a max of 3, THEN it gives 0, 1 and 2 and nothing else', () => {
    const seen = new Set();
    for (let i = 0; i < 1000; i++) seen.add(randomInt(3));
    assert.deepEqual([...seen].sort(), [0, 1, 2]);
  });
});

describe('pickInOrder', () => {
  for (const [order, allowed, triedFirst, inOrder] of [
    ['up', ['1', '5', '9'], ['15', '91'], (codes) => codes],
    ['down', ['0', '1', '2'], ['21', '02'], (codes) => codes.reverse()],
  ]) {
    it(`WHEN pressed until it stops, GIVEN counting ${order} and codes tried out of turn, THEN every other code comes once, in order, then nothing`, () => {
      const shown = pressUntilDone((tried) => pickInOrder(2, allowed, tried, order), allowed.length ** 2, new Set(triedFirst));
      assert.deepEqual(shown, inOrder(allCodes(2, allowed)).filter((c) => !triedFirst.includes(c)));
    });
  }
});

describe('parseCodes', () => {
  const digits = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

  for (const [name, text, valid] of [
    ['one per line', '1234\n0000\r\n2580', ['1234', '0000', '2580']],
    ['commas and semicolons', '1234, 0000;2580', ['1234', '0000', '2580']],
    ['spaces, dashes and dots inside a code', '1 2 3 4\n1-2-3-5\n1.2.3.6', ['1234', '1235', '1236']],
    ['blank lines', '\n\n1234\n\n', ['1234']],
    ['the same code twice', '1234\n1234\n12-34', ['1234']],
  ]) {
    it(`WHEN parsed, GIVEN ${name}, THEN it reads ${valid.join(', ')}`, () => {
      assert.deepEqual(parseCodes(text, 4, digits), { valid, invalid: [] });
    });
  }

  it('WHEN parsed, GIVEN entries of the wrong length or with letters, THEN they are rejected as typed', () => {
    const result = parseCodes('123\n12345\n12a4\n12-3\n1 2a4\n1234', 4, digits);
    assert.deepEqual(result, { valid: ['1234'], invalid: ['123', '12345', '12a4', '12-3', '1 2a4'] });
  });

  it('WHEN parsed, GIVEN a digit the lock does not have, THEN the code is rejected', () => {
    const result = parseCodes('159\n150', 3, ['1', '5', '9']);
    assert.deepEqual(result, { valid: ['159'], invalid: ['150'] });
  });
});
