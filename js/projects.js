// Pure functions about projects: which one to open, how to describe one, and
// checking a backup file before it is imported.

import { MAX_LENGTH, MIN_LENGTH, ORDERS, isValidCode, normalizeAllowed } from './codes.js';

export const APP_NAME = 'CFinder';
// The app's first name. Backups keep it so files saved before the rename still import.
export const BACKUP_APP = 'digit-guesser';
export const BACKUP_VERSION = 1;
const MAX_NAME = 80;
// The latest time a JavaScript date can hold; later ones make date display throw.
const MAX_TIME = 8.64e15;

/**
 * The project to open on arrival: the one opened last, else the unsolved one
 * used most recently, else the one used most recently. Null when there are
 * none; the caller then shows the form for a new project.
 */
export function pickStartProject(projects, lastId) {
  if (lastId && projects.some((p) => p.id === lastId)) return lastId;
  const recent = [...projects].sort((a, b) => b.updatedAt - a.updatedAt);
  return (recent.find((p) => p.status === 'active') ?? recent[0])?.id ?? null;
}

/** "0–9", or "1–3, 5, 7–9" for gaps. Runs of three or more become ranges. */
export function describeDigits(allowed) {
  const nums = normalizeAllowed(allowed).map(Number);
  const parts = [];
  let i = 0;
  while (i < nums.length) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    if (j - i >= 2) parts.push(`${nums[i]}–${nums[j]}`);
    else for (let k = i; k <= j; k++) parts.push(String(nums[k]));
    i = j + 1;
  }
  return parts.join(', ');
}

export function cleanName(name) {
  return String(name ?? '').trim().slice(0, MAX_NAME);
}

/**
 * Checks a parsed backup file and returns only the fields the app uses.
 * Throws an Error whose message can be shown to the person.
 */
export function validateBackup(data) {
  if (!data || data.app !== BACKUP_APP) {
    throw new Error(`This file is not a ${APP_NAME} backup.`);
  }
  if (data.version !== BACKUP_VERSION) {
    const which = Number.isInteger(data.version) ? ` version ${data.version}` : '';
    throw new Error(`This backup${which} is from another version of the app and cannot be read.`);
  }
  if (!Array.isArray(data.projects) || !Array.isArray(data.attempts)) {
    throw new Error('The backup is missing its locks or tries.');
  }

  const projects = data.projects.map((p, i) => {
    const where = `Lock ${i + 1}`;
    if (typeof p?.id !== 'string' || !p.id) throw new Error(`${where} has no id.`);
    const name = cleanName(p.name);
    if (!name) throw new Error(`${where} has no name.`);
    if (!Number.isInteger(p.length) || p.length < MIN_LENGTH || p.length > MAX_LENGTH) {
      throw new Error(`${where} has an invalid number of digits.`);
    }
    if (!Array.isArray(p.allowed)) throw new Error(`${where} has no allowed digits.`);
    const allowed = normalizeAllowed(p.allowed);
    if (allowed.length === 0 || allowed.length !== new Set(p.allowed.map(String)).size) {
      throw new Error(`${where} has invalid allowed digits.`);
    }
    const solved = p.status === 'solved';
    if (solved && !isValidCode(p.solvedCode, p.length, allowed)) {
      throw new Error(`${where} is marked solved without a valid code.`);
    }
    return {
      id: p.id,
      name,
      length: p.length,
      allowed,
      // Backups from before counting existed have no order: they were random.
      order: ORDERS.includes(p.order) ? p.order : 'random',
      status: solved ? 'solved' : 'active',
      solvedCode: solved ? p.solvedCode : null,
      solvedAt: solved ? toTime(p.solvedAt) : null,
      createdAt: toTime(p.createdAt),
      updatedAt: toTime(p.updatedAt),
    };
  });

  const byId = new Map(projects.map((p) => [p.id, p]));
  if (byId.size !== projects.length) throw new Error('The backup has two locks with the same id.');

  const attempts = data.attempts.map((a, i) => {
    const project = byId.get(a?.projectId);
    if (!project) throw new Error(`Try ${i + 1} belongs to no lock in the file.`);
    if (!isValidCode(a.code, project.length, project.allowed)) {
      throw new Error(`Try ${i + 1} (${String(a.code).slice(0, 12)}) does not fit its lock.`);
    }
    return {
      projectId: a.projectId,
      code: a.code,
      triedAt: toTime(a.triedAt),
      source: a.source === 'earlier' ? 'earlier' : 'generated',
    };
  });

  return { projects, attempts };
}

function toTime(value) {
  return Number.isFinite(value) && value > 0 && value <= MAX_TIME ? value : Date.now();
}
