// Everything the app keeps lives in one IndexedDB database in this browser.
//
//   projects  one record per lock, keyed by a random id
//   attempts  one record per tried code; the unique (projectId, code) index
//             makes saving a code a second time fail, even from another tab
//   settings  small key/value pairs: the project opened last, notice seen

const DB_NAME = 'digit-guesser';
const DB_VERSION = 1;

let dbPromise;

export function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) {
      reject(new Error('This browser cannot store data for websites, so the app cannot save your tries.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('projects', { keyPath: 'id' });
      const attempts = db.createObjectStore('attempts', { keyPath: 'id', autoIncrement: true });
      attempts.createIndex('byProject', 'projectId');
      attempts.createIndex('byProjectCode', ['projectId', 'code'], { unique: true });
      db.createObjectStore('settings', { keyPath: 'key' });
    };
    req.onsuccess = () => {
      const db = req.result;
      // A newer version of the app opened in another tab wants to upgrade.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function result(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Saving was cancelled.'));
  });
}

/** Lets an add fail on the unique index without cancelling the transaction. */
function skipDuplicate(req, onSkip) {
  req.onerror = (event) => {
    if (req.error?.name === 'ConstraintError') {
      event.preventDefault();
      event.stopPropagation();
      onSkip?.();
    }
  };
}

export async function listProjects() {
  const db = await openDb();
  return result(db.transaction('projects').objectStore('projects').getAll());
}

export async function getProject(id) {
  const db = await openDb();
  return result(db.transaction('projects').objectStore('projects').get(id));
}

export async function saveProject(project) {
  const db = await openDb();
  const tx = db.transaction('projects', 'readwrite');
  tx.objectStore('projects').put(project);
  await done(tx);
}

export async function deleteProject(id) {
  const db = await openDb();
  const tx = db.transaction(['projects', 'attempts'], 'readwrite');
  tx.objectStore('projects').delete(id);
  const attempts = tx.objectStore('attempts');
  const cursorReq = attempts.index('byProject').openKeyCursor(IDBKeyRange.only(id));
  cursorReq.onsuccess = () => {
    const cursor = cursorReq.result;
    if (!cursor) return;
    attempts.delete(cursor.primaryKey);
    cursor.continue();
  };
  await done(tx);
}

/** The project's tries, oldest first. */
export async function listAttempts(projectId) {
  const db = await openDb();
  const index = db.transaction('attempts').objectStore('attempts').index('byProject');
  // Records with the same index key come back in primary-key order, which is
  // the order they were saved in.
  return result(index.getAll(IDBKeyRange.only(projectId)));
}

export async function countAttempts(projectId) {
  const db = await openDb();
  const index = db.transaction('attempts').objectStore('attempts').index('byProject');
  return result(index.count(IDBKeyRange.only(projectId)));
}

/**
 * Saves codes as tried and marks the project as just used. Codes already
 * saved for the project are skipped. Returns the records actually added.
 * Fails if the project no longer exists, for example deleted in another tab.
 */
export async function addAttempts(projectId, codes, source) {
  const db = await openDb();
  const tx = db.transaction(['projects', 'attempts'], 'readwrite');
  const now = Date.now();
  const projects = tx.objectStore('projects');
  let missing = false;
  const projectReq = projects.get(projectId);
  projectReq.onsuccess = () => {
    missing = !projectReq.result;
    if (missing) tx.abort();
    else projects.put({ ...projectReq.result, updatedAt: now });
  };

  const store = tx.objectStore('attempts');
  const added = [];
  for (const code of codes) {
    const record = { projectId, code, triedAt: now, source };
    const req = store.add(record);
    req.onsuccess = () => added.push({ ...record, id: req.result });
    skipDuplicate(req);
  }
  try {
    await done(tx);
  } catch (err) {
    if (missing) throw new Error('This lock was deleted, perhaps in another tab.');
    throw err;
  }
  return added;
}

export async function deleteAttempt(id) {
  const db = await openDb();
  const tx = db.transaction('attempts', 'readwrite');
  tx.objectStore('attempts').delete(id);
  await done(tx);
}

export async function getSetting(key) {
  const db = await openDb();
  const row = await result(db.transaction('settings').objectStore('settings').get(key));
  return row?.value;
}

export async function setSetting(key, value) {
  const db = await openDb();
  const tx = db.transaction('settings', 'readwrite');
  tx.objectStore('settings').put({ key, value });
  await done(tx);
}

/**
 * Adds a checked backup (see validateBackup) to what is already stored.
 * A project already here keeps its name and gains the file's tries it lacks;
 * if the file says it was opened, it is marked opened here too. A project
 * with the same id but different digits is left alone and counted.
 */
export async function importBackup({ projects, attempts }) {
  const local = new Map((await listProjects()).map((p) => [p.id, p]));
  const db = await openDb();
  const tx = db.transaction(['projects', 'attempts'], 'readwrite');
  const projectStore = tx.objectStore('projects');
  const attemptStore = tx.objectStore('attempts');
  const summary = { newProjects: 0, mergedProjects: 0, skippedProjects: 0, newTries: 0, knownTries: 0 };
  const usable = new Set();

  for (const p of projects) {
    const mine = local.get(p.id);
    if (!mine) {
      projectStore.add(p);
      usable.add(p.id);
      summary.newProjects++;
    } else if (mine.length !== p.length || mine.allowed.join('') !== p.allowed.join('')) {
      summary.skippedProjects++;
    } else {
      usable.add(p.id);
      summary.mergedProjects++;
      if (p.status === 'solved' && mine.status !== 'solved') {
        projectStore.put({ ...mine, status: 'solved', solvedCode: p.solvedCode, solvedAt: p.solvedAt });
      }
    }
  }

  // Oldest first, so the merged history reads in the order codes were tried.
  const ordered = attempts.filter((a) => usable.has(a.projectId)).sort((a, b) => a.triedAt - b.triedAt);
  for (const a of ordered) {
    const req = attemptStore.add({ ...a });
    req.onsuccess = () => summary.newTries++;
    skipDuplicate(req, () => summary.knownTries++);
  }

  await done(tx);
  return summary;
}
