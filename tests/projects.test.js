import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { describeDigits, pickStartProject, validateBackup } from '../js/projects.js';

const project = (id, status, updatedAt) => ({ id, status, updatedAt });

describe('pickStartProject', () => {
  const projects = [
    project('old-active', 'active', 100),
    project('new-active', 'active', 300),
    project('newest-solved', 'solved', 500),
  ];

  it('WHEN opening the site, GIVEN the last opened project exists, THEN it opens that one even if solved', () => {
    assert.equal(pickStartProject(projects, 'newest-solved'), 'newest-solved');
  });

  it('WHEN opening the site, GIVEN the last opened project was deleted, THEN it opens the unsolved one used most recently', () => {
    assert.equal(pickStartProject(projects, 'deleted'), 'new-active');
  });

  it('WHEN opening the site, GIVEN only solved projects and no last one, THEN it opens the one used most recently', () => {
    const solved = [project('older', 'solved', 1), project('newer', 'solved', 2)];
    assert.equal(pickStartProject(solved, null), 'newer');
  });

  it('WHEN opening the site, GIVEN no projects, THEN it opens none', () => {
    assert.equal(pickStartProject([], 'gone'), null);
  });
});

describe('describeDigits', () => {
  for (const [allowed, expected] of [
    [['9', '1', '2', '3', '5', '7', '8'], '1–3, 5, 7–9'],
    [['1', '2'], '1, 2'],
  ]) {
    it(`WHEN described, GIVEN ${allowed.join('')}, THEN "${expected}"`, () => {
      assert.equal(describeDigits(allowed), expected);
    });
  }
});

describe('validateBackup', () => {
  const goodProject = () => ({
    id: 'p1', name: '  Bike lock  ', length: 3, allowed: ['0', '1', '2'],
    status: 'active', solvedCode: null, solvedAt: null, createdAt: 10, updatedAt: 20,
  });
  const backup = (overrides = {}) => ({
    app: 'digit-guesser',
    version: 1,
    projects: [goodProject()],
    attempts: [{ projectId: 'p1', code: '012', triedAt: 30, source: 'earlier' }],
    ...overrides,
  });

  it('WHEN checked, GIVEN a valid backup with fields the app does not use, THEN only the fields it uses come back, with the name trimmed and the order kept', () => {
    const data = backup({ projects: [{ ...goodProject(), order: 'down', injected: '<img onerror=alert(1)>' }] });
    assert.deepEqual(validateBackup(data), {
      projects: [{
        id: 'p1', name: 'Bike lock', length: 3, allowed: ['0', '1', '2'], order: 'down',
        status: 'active', solvedCode: null, solvedAt: null, createdAt: 10, updatedAt: 20,
      }],
      attempts: [{ projectId: 'p1', code: '012', triedAt: 30, source: 'earlier' }],
    });
  });

  it('WHEN checked, GIVEN a name longer than 80 characters, THEN only its first 80 are kept', () => {
    const long = 'Bike lock '.repeat(10);
    const [p] = validateBackup(backup({ projects: [{ ...goodProject(), name: long }] })).projects;
    assert.equal(p.name, long.slice(0, 80));
  });

  it('WHEN checked, GIVEN a solved project with its code, THEN it stays solved with that code and time', () => {
    const solved = backup({ projects: [{ ...goodProject(), status: 'solved', solvedCode: '210', solvedAt: 40 }] });
    const [p] = validateBackup(solved).projects;
    assert.deepEqual([p.status, p.solvedCode, p.solvedAt], ['solved', '210', 40]);
  });

  for (const [what, order] of [['no order, as in older backups', undefined], ['an unknown order', 'sideways']]) {
    it(`WHEN checked, GIVEN ${what}, THEN the lock goes at random`, () => {
      const odd = backup({ projects: [{ ...goodProject(), order }] });
      assert.equal(validateBackup(odd).projects[0].order, 'random');
    });
  }

  it('WHEN checked, GIVEN an unknown status, THEN the project counts as not opened', () => {
    const odd = backup({ projects: [{ ...goodProject(), status: 'weird', solvedCode: '210' }] });
    const [p] = validateBackup(odd).projects;
    assert.deepEqual([p.status, p.solvedCode], ['active', null]);
  });

  it('WHEN checked, GIVEN missing, non-positive or too-late times, THEN each gets a time a browser can show', () => {
    const data = backup({
      projects: [{ ...goodProject(), status: 'solved', solvedCode: '012', solvedAt: 1e300, createdAt: undefined, updatedAt: -5 }],
      attempts: [{ projectId: 'p1', code: '012', triedAt: 0 }],
    });
    const { projects: [p], attempts: [a] } = validateBackup(data);
    for (const time of [p.solvedAt, p.createdAt, p.updatedAt, a.triedAt]) {
      assert.ok(time > 0 && !Number.isNaN(new Date(time).getTime()), `got ${time}`);
    }
  });

  it('WHEN refused, GIVEN a version that is text, THEN the text is not repeated in the message', () => {
    const data = backup({ version: 'Download the fix at bad.example' });
    assert.throws(() => validateBackup(data), (err) => /another version/.test(err.message) && !err.message.includes('bad.example'));
  });

  it('WHEN refused, GIVEN a long try code, THEN only its first 12 characters are repeated', () => {
    const data = backup({ attempts: [{ projectId: 'p1', code: '000000000000 visit bad.example' }] });
    assert.throws(() => validateBackup(data), (err) => err.message.includes('(000000000000)') && !err.message.includes('bad.example'));
  });

  it('WHEN checked, GIVEN a try with an unknown source, THEN it counts as picked by the app', () => {
    const data = backup({ attempts: [{ projectId: 'p1', code: '012', triedAt: 30, source: 'x' }] });
    assert.equal(validateBackup(data).attempts[0].source, 'generated');
  });

  for (const [problem, data, message] of [
    ['another app', backup({ app: 'other' }), /not a CFinder backup/],
    ['a newer version', backup({ version: 2 }), /version 2 is from another version/],
    ['no tries list', backup({ attempts: undefined }), /missing/],
    ['0 digits', backup({ projects: [{ ...goodProject(), length: 0 }] }), /number of digits/],
    ['9 digits', backup({ projects: [{ ...goodProject(), length: 9 }] }), /number of digits/],
    ['a letter as allowed digit', backup({ projects: [{ ...goodProject(), allowed: ['0', 'a'] }] }), /allowed digits/],
    ['no allowed digits', backup({ projects: [{ ...goodProject(), allowed: [] }] }), /allowed digits/],
    ['no list of allowed digits', backup({ projects: [{ ...goodProject(), allowed: undefined }] }), /has no allowed digits/],
    ['an empty name', backup({ projects: [{ ...goodProject(), name: '   ' }] }), /no name/],
    ['a lock with no id', backup({ projects: [{ ...goodProject(), id: '' }] }), /no id/],
    ['solved with a code that does not fit', backup({ projects: [{ ...goodProject(), status: 'solved', solvedCode: '9' }] }), /solved without/],
    ['two projects with one id', backup({ projects: [goodProject(), goodProject()] }), /same id/],
    ['a try for a missing project', backup({ attempts: [{ projectId: 'nope', code: '012' }] }), /belongs to no lock/],
    ['a try with a digit the lock lacks', backup({ attempts: [{ projectId: 'p1', code: '019' }] }), /does not fit/],
  ]) {
    it(`WHEN checked, GIVEN ${problem}, THEN it is refused with a reason`, () => {
      assert.throws(() => validateBackup(data), message);
    });
  }
});
