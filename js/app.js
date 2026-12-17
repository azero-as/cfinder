// Screens and buttons. Two pages, picked by the part of the address after #:
//   #/project/<id>  one lock: the code to try, progress, history, export
//   #/new           the form for a new lock
// Anything else opens the lock used last (see pickStartProject). The side
// panel lists every lock and holds backup import. In the code a lock is
// called a project.

import * as db from './db.js';
import { ALL_DIGITS, MAX_LENGTH, MIN_LENGTH, ORDERS, codeFromIndex, codesInPlay, parseCodes, pickInOrder, pickNext, spaceSize } from './codes.js';
import { APP_NAME, BACKUP_APP, BACKUP_VERSION, cleanName, describeDigits, pickStartProject, validateBackup } from './projects.js';

const app = document.getElementById('app');
// Taken out of the page by the first render; newView puts it back for first-time visitors.
const pitch = document.getElementById('pitch');
const pitchMore = document.getElementById('pitch-more');
const homeTitle = document.title;
const numbers = new Intl.NumberFormat();
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
// Significant digits, not decimals: with one decimal, 0.01% would show as 0%.
const chancePercent = new Intl.NumberFormat(undefined, { style: 'percent', maximumSignificantDigits: 3 });
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const HISTORY_PAGE = 100;
const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

// A message to show on the next page, for actions that change page.
let notice = '';
// The project on screen, so the Projects menu can mark it.
let currentProjectId = null;

// ---------- helpers

/** Builds an element. Strings become text, never HTML. */
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

const plural = (n, one, many = `${one}s`) => `${numbers.format(n)} ${n === 1 ? one : many}`;
const spaced = (code) => [...code].join(' ');

function listSome(items, max = 8) {
  const head = items.slice(0, max).join(', ');
  return items.length > max ? `${head} and ${items.length - max} more` : head;
}

const ORDER_NAMES = { random: 'Random', up: 'Count up', down: 'Count down' };

function describeProject(p) {
  const total = spaceSize(p.length, p.allowed);
  const order = p.order === 'up' || p.order === 'down' ? ` · ${ORDER_NAMES[p.order].toLowerCase()}` : '';
  return `${plural(p.length, 'digit')} · ${describeDigits(p.allowed)} · ${plural(total, 'combination')}${order}`;
}

/**
 * The code as a row of dial rings. Each ring also shows the digits just above
 * and below, as a real 0–9 ring would, whatever digits the lock allows.
 * Given the code shown before, only the rings that changed roll, and each
 * rolls the short way round, as a real ring would.
 */
function codeBoxes(code, length, before = null) {
  const el = h('div', { class: 'code', 'aria-hidden': 'true' });
  el.style.setProperty('--n', length);
  let turning = 0;
  for (const [i, d] of [...(code ?? '–'.repeat(length))].entries()) {
    const n = Number(d);
    const near = (step) => (Number.isInteger(n) ? String((n + step + 10) % 10) : '');
    const ring = h('span', { class: 'digit' },
      h('span', { class: 'near' }, near(-1)),
      h('span', { class: 'now' }, d),
      h('span', { class: 'near' }, near(1)));
    const was = Number(before?.[i]);
    if (!before || before[i] !== d) {
      ring.classList.add('turn');
      ring.style.setProperty('--i', turning++);
      // Counting up brings the next digit in from below; a step of 6 or more is shorter the other way.
      const step = Number.isInteger(n) && Number.isInteger(was) ? (n - was + 10) % 10 : 9;
      ring.style.setProperty('--from', step <= 5 ? 1 : -1);
    }
    el.append(ring);
  }
  return el;
}

/**
 * A "Load from a text file" button. It puts the file's text in `textarea`
 * so the person can check the codes before saving them.
 */
function textFileButton(textarea, status, nextStep) {
  const input = h('input', {
    type: 'file', class: 'sr-only', accept: '.txt,.csv,text/plain,text/csv',
    onchange: async () => {
      const file = input.files[0];
      input.value = '';
      if (!file) return;
      if (file.size > MAX_IMPORT_BYTES) {
        status.textContent = 'That file is too large.';
        return;
      }
      textarea.value = await file.text();
      status.textContent = `Loaded ${file.name}. ${nextStep}`;
      textarea.focus();
    },
  });
  return h('label', { class: 'button file' }, 'Load from a text file', input);
}

function downloadJson(data, fileName) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = h('a', { href: url, download: fileName });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The code on screen: the newest one the app picked, not one typed in. */
const currentAttempt = (attempts) => attempts.findLast((a) => a.source === 'generated') ?? null;

/**
 * Picks an untried code and saves it. If another open tab saved the same
 * code a moment earlier, the save is skipped and it picks again.
 * Returns null when every code is tried.
 */
async function generateNext(project, tried) {
  for (let i = 0; i < 10; i++) {
    const code = project.order === 'up' || project.order === 'down'
      ? pickInOrder(project.length, project.allowed, tried, project.order)
      : pickNext(project.length, project.allowed, tried);
    if (code === null) return null;
    const [added] = await db.addAttempts(project.id, [code], 'generated');
    if (added) return added;
    tried.add(code);
  }
  throw new Error('Could not save a new code. Reload the page and try again.');
}

// ---------- routing

let navigation = 0;

async function route() {
  const mine = ++navigation;
  const [page, rawId] = location.hash.replace(/^#\/?/, '').split('/');
  let view;
  try {
    if (page === 'project' && rawId) view = await projectView(decodeURIComponent(rawId));
    else if (page === 'new') view = await newView();
    else view = await startView();
  } catch (err) {
    view = errorView(err);
  }
  // A newer navigation started while this page was loading.
  if (mine !== navigation || !view) return;

  currentProjectId = view.projectId ?? null;
  if (notice) {
    view.el.prepend(h('p', { class: 'notice', role: 'status' }, notice));
    notice = '';
  }
  app.replaceChildren(view.el);
  document.title = view.title ? `${view.title} – ${APP_NAME}` : homeTitle;
  view.el.querySelector('h1')?.focus();
  renderSidebar().catch(() => {});
}

async function startView() {
  const [projects, lastId] = await Promise.all([db.listProjects(), db.getSetting('lastProjectId')]);
  const id = pickStartProject(projects, lastId);
  const target = id ? `#/project/${encodeURIComponent(id)}` : '#/new';
  // replace, so the Back button does not return here and bounce forward again.
  location.replace(target);
  return null;
}

function errorView(err) {
  return {
    title: 'Error',
    el: h('section', { class: 'stack' },
      h('h1', { tabindex: '-1' }, 'Something went wrong'),
      h('p', {}, err?.message || String(err)),
      h('button', { type: 'button', onclick: () => location.reload() }, 'Reload')),
  };
}

// ---------- one project

async function projectView(id) {
  let project = await db.getProject(id);
  if (!project) {
    if ((await db.getSetting('lastProjectId')) === id) await db.setSetting('lastProjectId', null);
    return {
      title: 'Not found',
      el: h('section', { class: 'stack' },
        h('h1', { tabindex: '-1' }, 'Lock not found'),
        h('p', {}, 'It may have been deleted, or it was made in another browser.'),
        h('div', { class: 'row' }, h('a', { class: 'button', href: '#/' }, 'Open the last used lock'))),
    };
  }
  await db.setSetting('lastProjectId', id);
  let attempts = await db.listAttempts(id);
  const total = spaceSize(project.length, project.allowed);
  let busy = false;
  let problem = '';
  let shownCount = HISTORY_PAGE;
  let lastShown = null;

  // --- the code to try
  const title = h('h1', { tabindex: '-1' }, project.name);
  const meta = h('p', { class: 'meta' });
  const label = h('p', { class: 'code-label' });
  const codeSlot = h('div', { class: 'code-slot' });
  const chance = h('p', { class: 'chance' });
  const live = h('p', { class: 'sr-only', 'aria-live': 'polite' });
  const nextBtn = h('button', { type: 'button', class: 'primary big', onclick: onNext }, 'Next code');
  const openedBtn = h('button', { type: 'button', class: 'success big', onclick: onOpened }, 'It opened!');
  const actions = h('div', { class: 'actions' }, nextBtn, openedBtn);
  const note = h('p', { class: 'note', tabindex: '-1' });
  const reopenBtn = h('button', { type: 'button', onclick: onReopen }, 'It did not open after all');
  const progressText = h('p', { class: 'progress-text' });
  const progress = h('progress', { max: String(total), value: '0', 'aria-label': 'Combinations tried' });

  // --- codes tried before using the app
  const earlierText = h('textarea', {
    id: 'earlier-codes', rows: '4', spellcheck: 'false', autocomplete: 'off',
    placeholder: `${'1'.repeat(project.length)}\n${'0'.repeat(project.length)}`,
  });
  const earlierStatus = h('p', { class: 'status', role: 'status' });
  const earlier = h('details', { class: 'panel' },
    h('summary', {}, 'Add codes you already tried'),
    h('form', { class: 'stack', onsubmit: onAddEarlier },
      h('label', { for: 'earlier-codes' }, 'Codes'),
      earlierText,
      h('p', { class: 'desc' }, 'One code per line, or separated by commas or semicolons. Spaces, dashes and dots inside a code are ignored. These codes will never be shown to you.'),
      h('div', { class: 'row' },
        h('button', { class: 'primary' }, 'Add as tried'),
        textFileButton(earlierText, earlierStatus, 'Check the codes, then press Add as tried.')),
      earlierStatus));

  // --- history
  const historyTitle = h('h2', { id: 'history-title', tabindex: '-1' });
  const filter = h('input', {
    type: 'search', inputmode: 'numeric', autocomplete: 'off',
    placeholder: 'Was a code tried? Type it here', 'aria-label': 'Find a tried code',
    oninput: () => { shownCount = HISTORY_PAGE; renderHistory(); },
  });
  const filterNote = h('p', { class: 'hint', role: 'status' });
  const list = h('ol', { class: 'history' });
  const more = h('button', { type: 'button', onclick: () => { shownCount += HISTORY_PAGE; renderHistory(); } }, 'Show more');

  // --- settings
  const nameInput = h('input', { id: 'rename', value: project.name, maxlength: '80', required: true, autocomplete: 'off' });
  const settingsStatus = h('p', { class: 'status', role: 'status' });
  const exportStatus = h('p', { class: 'status', role: 'status' });
  const orderStatus = h('p', { class: 'status', role: 'status' });
  const order = orderPicker('order', project.order ?? 'random', onOrder);
  order.showExamples(project.length, project.allowed);
  const settings = h('details', { class: 'panel' },
    h('summary', {}, 'Lock settings'),
    h('div', { class: 'stack' },
      h('form', { class: 'stack', onsubmit: onRename },
        h('label', { for: 'rename' }, 'Name'),
        h('div', { class: 'row' }, nameInput, h('button', {}, 'Save name')),
        settingsStatus),
      order.el,
      orderStatus,
      h('h3', {}, 'Backup'),
      h('p', { class: 'desc' }, 'Save this lock and its tried codes to a file, to keep a copy or to move it to another device. Bring it back with Import backup in the side panel. The file holds every tried code, including the one that opened the lock, so keep it private.'),
      h('div', { class: 'row' }, h('button', { type: 'button', onclick: onExport }, 'Export backup')),
      exportStatus,
      h('h3', {}, 'Delete'),
      h('p', { class: 'desc' }, 'The number of digits and the allowed digits are fixed. If they were wrong, delete this lock and make a new one.'),
      h('button', { type: 'button', class: 'danger', onclick: onDelete }, 'Delete lock')));

  const el = h('section', { class: 'project stack' },
    h('div', { class: 'page-head' }, title, meta),
    h('div', { class: 'card code-card' }, label, codeSlot, chance, live, actions, note, reopenBtn),
    h('div', { class: 'progress-wrap' }, progressText, progress),
    earlier,
    h('section', { class: 'card stack', 'aria-labelledby': 'history-title' }, historyTitle, filter, filterNote, list, more),
    settings);

  function update() {
    const tried = attempts.length;
    const current = currentAttempt(attempts);
    const solved = project.status === 'solved';
    const code = solved ? project.solvedCode : current?.code ?? null;

    meta.textContent = describeProject(project);
    label.textContent = solved ? 'Opened with' : code ? 'Try this code' : 'No code yet';
    // Only redraw the dial when the code changes: update() runs again right
    // after each action, and redrawing then would cut the roll short.
    if (!codeSlot.firstChild || code !== lastShown) {
      const boxes = codeBoxes(code, project.length, lastShown);
      if (code && lastShown !== null) boxes.classList.add('pop');
      lastShown = code;
      codeSlot.replaceChildren(boxes);
    }

    chance.hidden = solved || !current;
    if (!chance.hidden) {
      chance.replaceChildren(
        h('strong', {}, chancePercent.format(1 / codesInPlay(total, tried))),
        ' chance this is the one');
    }

    // Not disabled while busy: a disabled button loses keyboard focus.
    // act() ignores presses until the last one is done.
    actions.hidden = solved;
    nextBtn.disabled = tried >= total;
    openedBtn.disabled = !current;
    reopenBtn.hidden = !solved;

    if (problem) {
      note.textContent = problem;
    } else if (solved) {
      note.textContent = `Marked as opened on ${dates.format(project.solvedAt)}, with ${plural(tried, 'code')} tried.`;
    } else if (tried >= total) {
      note.textContent = `All ${plural(total, 'combination')} have now come up. If the lock is still shut, check the number of digits and which digits are allowed.`;
    } else {
      note.textContent = '';
    }
    note.hidden = !note.textContent;

    progressText.textContent = `${numbers.format(tried)} of ${numbers.format(total)} tried (${percent.format(tried / total)})`;
    progress.value = tried;
    historyTitle.textContent = `Tried codes (${numbers.format(tried)})`;
    renderHistory();
  }

  function renderHistory() {
    const current = currentAttempt(attempts);
    const query = filter.value.replace(/\D/g, '');
    const newestFirst = attempts.toReversed();
    const matches = query ? newestFirst.filter((a) => a.code.includes(query)) : newestFirst;

    list.replaceChildren(...matches.slice(0, shownCount).map((a) => {
      const isCurrent = a.id === current?.id;
      return h('li', {},
        h('span', { class: 'code-small' }, a.code),
        h('span', { class: 'details' },
          h('span', { class: 'when' }, dates.format(a.triedAt)),
          a.source === 'earlier' ? h('span', { class: 'tag' }, 'added by you') : null,
          isCurrent ? h('span', { class: 'tag accent' }, project.status === 'solved' ? 'opened it' : 'showing now') : null),
        isCurrent
          ? null
          : h('button', {
            type: 'button', class: 'remove',
            title: 'Not tried after all: let it come up again',
            'aria-label': `Remove ${spaced(a.code)}, not tried after all`,
            onclick: () => onRemove(a),
          }, '×'));
    }));
    more.hidden = matches.length <= shownCount;

    if (!query) filterNote.textContent = '';
    else if (matches.length) filterNote.textContent = `${plural(matches.length, 'tried code')} ${matches.length === 1 ? 'matches' : 'match'}.`;
    else if (query.length === project.length) filterNote.textContent = `${query} has not been tried yet.`;
    else filterNote.textContent = 'No tried code contains these digits.';
  }

  async function reload() {
    const fresh = await db.getProject(id);
    if (!fresh) {
      notice = 'That lock was deleted, perhaps in another tab.';
      location.hash = '#/';
      return;
    }
    project = fresh;
    attempts = await db.listAttempts(id);
    update();
    // The side panel shows each lock's progress and name.
    renderSidebar().catch(() => {});
  }

  /** Runs one action at a time, then moves focus to `focusAfter`. */
  async function act(fn, focusAfter) {
    if (busy) return;
    busy = true;
    problem = '';
    try {
      await fn();
    } catch (err) {
      problem = err.message;
    } finally {
      busy = false;
      update();
    }
    // Next is disabled once every code is tried; then read out why instead.
    (focusAfter?.disabled ? note : focusAfter)?.focus();
  }

  function onNext() {
    return act(async () => {
      const added = await generateNext(project, new Set(attempts.map((a) => a.code)));
      await reload();
      live.textContent = added ? `Next code: ${spaced(added.code)}` : 'No untried codes left.';
    }, nextBtn);
  }

  function onOpened() {
    return act(async () => {
      const current = currentAttempt(attempts);
      const now = Date.now();
      await db.saveProject({ ...project, status: 'solved', solvedCode: current.code, solvedAt: now, updatedAt: now });
      await reload();
    }, note);
  }

  function onReopen() {
    return act(async () => {
      await db.saveProject({ ...project, status: 'active', solvedCode: null, solvedAt: null, updatedAt: Date.now() });
      await reload();
    }, nextBtn);
  }

  function onRemove(attempt) {
    return act(async () => {
      await db.deleteAttempt(attempt.id);
      await reload();
      live.textContent = `${spaced(attempt.code)} removed. It can come up again.`;
    }, historyTitle);
  }

  async function onAddEarlier(event) {
    event.preventDefault();
    const { valid, invalid } = parseCodes(earlierText.value, project.length, project.allowed);
    if (!valid.length && !invalid.length) {
      earlierStatus.textContent = 'Type or paste at least one code.';
      return;
    }
    await act(async () => {
      const added = valid.length ? await db.addAttempts(id, valid, 'earlier') : [];
      const known = valid.length - added.length;
      const parts = [`Added ${plural(added.length, 'code')}.`];
      if (known) parts.push(`${plural(known, 'code')} ${known === 1 ? 'was' : 'were'} already tried.`);
      if (invalid.length) {
        parts.push(`Not added, wrong length or digit: ${listSome(invalid)}. They are left in the box to fix.`);
      }
      earlierStatus.textContent = parts.join(' ');
      earlierText.value = invalid.join('\n');
      await reload();
    });
  }

  async function onOrder(value) {
    await act(async () => {
      await db.saveProject({ ...project, order: value, updatedAt: Date.now() });
      await reload();
      orderStatus.textContent = 'Saved. The next code follows the new order.';
    });
  }

  async function onRename(event) {
    event.preventDefault();
    const name = cleanName(nameInput.value);
    if (!name) return;
    await act(async () => {
      await db.saveProject({ ...project, name, updatedAt: Date.now() });
      await reload();
      title.textContent = name;
      document.title = `${name} – ${APP_NAME}`;
      settingsStatus.textContent = 'Name saved.';
    });
  }

  function onExport() {
    const backup = {
      app: BACKUP_APP,
      version: BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      projects: [project],
      attempts: attempts.map(({ projectId, code, triedAt, source }) => ({ projectId, code, triedAt, source })),
    };
    const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'lock';
    const fileName = `cfinder-${slug}-${new Date().toISOString().slice(0, 10)}.json`;
    downloadJson(backup, fileName);
    exportStatus.textContent = `Saved ${fileName} with ${plural(attempts.length, 'tried code')}.`;
  }

  async function onDelete() {
    const sure = confirm(`Delete "${project.name}" and its ${plural(attempts.length, 'tried code')}? This cannot be undone.`);
    if (!sure) return;
    await db.deleteProject(id);
    await db.setSetting('lastProjectId', null);
    notice = `Deleted "${project.name}".`;
    location.hash = '#/';
  }

  update();
  return { title: project.name, projectId: id, el };
}

// ---------- backup import

/**
 * An "Import backup" file picker, styled as a link. On success it passes a summary of what was
 * added to `onDone`; on failure it says why in `status`.
 */
function importButton(status, onDone) {
  const input = h('input', {
    type: 'file', class: 'sr-only', accept: '.json,application/json',
    onchange: async () => {
      const file = input.files[0];
      input.value = '';
      if (!file) return;
      let summary;
      try {
        summary = await importBackupFile(file);
      } catch (err) {
        status.textContent = `Import failed: ${err.message}`;
        return;
      }
      await onDone(summary);
    },
  });
  return h('label', { class: 'link file' }, 'Import backup', input);
}

/** Reads, checks and stores a backup file. Returns a summary to show. */
async function importBackupFile(file) {
  if (file.size > MAX_IMPORT_BYTES) throw new Error('That file is too large to be a backup.');
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error(`This file is not a ${APP_NAME} backup.`);
  }
  const s = await db.importBackup(validateBackup(data));
  return [
    `Imported ${plural(s.newProjects, 'new lock')}`,
    s.mergedProjects ? ` and merged ${plural(s.mergedProjects, 'existing lock')}` : '',
    `: ${plural(s.newTries, 'tried code')} added`,
    s.knownTries ? `, ${numbers.format(s.knownTries)} already here` : '',
    '.',
    s.skippedProjects ? ` Skipped ${plural(s.skippedProjects, 'lock')} whose digits differ from the one stored here.` : '',
  ].join('');
}

/**
 * Radio buttons for how a lock is worked through, each with the first codes
 * it would show. Call showExamples when the digits change.
 */
function orderPicker(groupName, current, onChange) {
  const inputs = ORDERS.map((order) => h('input', {
    type: 'radio', name: groupName, value: order, checked: order === current,
    onchange: () => onChange?.(order),
  }));
  const examples = ORDERS.map(() => h('span', { class: 'example' }));
  const el = h('fieldset', { class: 'field' },
    h('legend', {}, 'Order'),
    h('div', { class: 'order-picker' },
      ORDERS.map((order, i) => h('label', { class: 'option' }, inputs[i], h('span', { class: 'option-name' }, ORDER_NAMES[order]), examples[i]))),
    h('p', { class: 'hint' }, 'Counting is quicker by hand: most tries only turn the last ring.'));

  function showExamples(length, allowed) {
    const total = Number.isInteger(length) && length >= MIN_LENGTH && length <= MAX_LENGTH && allowed.length
      ? spaceSize(length, allowed) : 0;
    const at = (i) => codeFromIndex(i, length, allowed);
    examples[0].textContent = total ? 'No pattern' : '';
    examples[1].textContent = total > 1 ? `${at(0)}, ${at(1)}, …` : '';
    examples[2].textContent = total > 1 ? `${at(total - 1)}, ${at(total - 2)}, …` : '';
  }
  return { el, showExamples, value: () => inputs.find((input) => input.checked)?.value ?? 'random' };
}

// ---------- side panel

const sidebarBody = document.getElementById('sidebar-body');
const sidebarToggle = document.getElementById('sidebar-toggle');
const content = document.querySelector('.content');
const privacy = document.getElementById('privacy');
// Below this width the panel is laid over the page instead of beside it.
const narrow = matchMedia('(max-width: 767px)');

/**
 * Opens or closes the side panel. On a narrow screen the panel covers the
 * page, so the page is made unreachable (inert) while it is open.
 */
function setSidebar(open) {
  document.body.classList.toggle('sidebar-open', open);
  sidebarToggle.setAttribute('aria-expanded', String(open));
  content.inert = open && narrow.matches;
}

const closeIfNarrow = () => {
  if (narrow.matches) setSidebar(false);
};

/** Fills the side panel from storage, with `message` in its status line. */
async function renderSidebar(message = '') {
  const projects = (await db.listProjects()).sort((a, b) => b.updatedAt - a.updatedAt);
  const counts = await Promise.all(projects.map((p) => db.countAttempts(p.id)));
  const status = h('p', { class: 'status', role: 'status', tabindex: '-1' }, message);

  const items = projects.map((p, i) => {
    const total = spaceSize(p.length, p.allowed);
    const solved = p.status === 'solved';
    return h('li', {},
      h('a', {
        class: 'lock-link', href: `#/project/${encodeURIComponent(p.id)}`, onclick: closeIfNarrow,
        'aria-current': p.id === currentProjectId ? 'page' : null,
      },
        h('span', { class: 'name' }, p.name),
        h('span', { class: solved ? 'badge solved' : 'badge' },
          solved ? `Opened with ${p.solvedCode}` : `${numbers.format(counts[i])} of ${numbers.format(total)} tried`)));
  });

  async function onImported(summary) {
    if (!projects.length) {
      // There was nothing to show before: open what the backup brought in.
      notice = summary;
      closeIfNarrow();
      location.hash = '#/';
      return;
    }
    await renderSidebar(summary);
    sidebarBody.querySelector('.status')?.focus();
  }

  sidebarBody.replaceChildren(
    h('a', { class: 'button primary', href: '#/new', onclick: closeIfNarrow }, '+ New lock'),
    h('h2', { class: 'side-title' }, 'Locks'),
    projects.length ? h('ul', { class: 'locks' }, items) : h('p', { class: 'hint' }, 'No locks yet.'),
    h('div', { class: 'side-foot' },
      h('div', { class: 'foot-links' },
        importButton(status, onImported),
        h('button', { type: 'button', class: 'link', onclick: () => privacy.showModal() }, 'Privacy')),
      status));
}

// ---------- new project

async function newView() {
  const firstTime = (await db.listProjects()).length === 0;

  // Each field has its error right below it, tied to it with aria-describedby.
  const fieldError = (id) => h('p', { id, class: 'error' });
  const nameError = fieldError('name-error');
  const lengthError = fieldError('length-error');
  const digitsError = fieldError('digits-error');
  const earlierError = fieldError('new-earlier-error');
  const saveError = h('p', { class: 'error', role: 'alert' });

  const name = h('input', {
    id: 'name', required: true, maxlength: '80', placeholder: 'Bike lock', autocomplete: 'off',
    'aria-describedby': 'name-error',
  });
  const length = h('input', {
    id: 'length', type: 'number', min: String(MIN_LENGTH), max: String(MAX_LENGTH),
    value: '4', required: true, inputmode: 'numeric', 'aria-describedby': 'length-error',
  });
  const boxes = ALL_DIGITS.map((d) => h('input', { type: 'checkbox', value: d, checked: true }));
  const digits = h('fieldset', { class: 'field', 'aria-describedby': 'digits-error' },
    h('legend', {}, 'Allowed digits'),
    h('div', { class: 'digit-picker' }, boxes.map((box, i) => h('label', { class: 'chip' }, box, h('span', {}, ALL_DIGITS[i])))),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'link', onclick: () => setAll(true) }, 'Select all'),
      h('button', { type: 'button', class: 'link', onclick: () => setAll(false) }, 'Clear')),
    digitsError);
  const count = h('p', { class: 'count', 'aria-live': 'polite' });
  const order = orderPicker('new-order', 'random');
  const earlierText = h('textarea', {
    id: 'new-earlier', rows: '3', spellcheck: 'false', autocomplete: 'off', placeholder: '1234\n0000',
    'aria-describedby': 'new-earlier-error',
  });
  const earlierStatus = h('p', { class: 'status', role: 'status' });
  const earlierPanel = h('details', { class: 'panel' },
    h('summary', {}, 'Codes you already tried (optional)'),
    h('div', { class: 'stack' },
      h('label', { for: 'new-earlier' }, 'Codes'),
      earlierText,
      earlierError,
      h('p', { class: 'desc' }, 'One code per line, or separated by commas or semicolons. Spaces, dashes and dots inside a code are ignored. These will never be shown to you. You can add more later.'),
      h('div', { class: 'row' }, textFileButton(earlierText, earlierStatus, 'Check the codes, then create the lock.')),
      earlierStatus));
  const submit = h('button', { class: 'primary big' }, 'Create and show the first code');

  const fields = [[name, nameError], [length, lengthError], [digits, digitsError], [earlierText, earlierError]];
  const allowed = () => boxes.filter((b) => b.checked).map((b) => b.value);

  function setError(field, errorEl, message) {
    errorEl.textContent = message;
    if (message && field !== digits) field.setAttribute('aria-invalid', 'true');
    else field.removeAttribute('aria-invalid');
  }

  function setAll(on) {
    for (const b of boxes) b.checked = on;
    if (on) setError(digits, digitsError, '');
    updateCount();
  }

  function updateCount() {
    const n = Number(length.value);
    const a = allowed();
    count.textContent = Number.isInteger(n) && n >= MIN_LENGTH && n <= MAX_LENGTH && a.length
      ? `${plural(spaceSize(n, a), 'combination')} to work through.`
      : '';
    order.showExamples(n, a);
  }

  function onInput(event) {
    updateCount();
    // Clear a field's error as soon as the person changes that field.
    for (const [field, errorEl] of fields) {
      if (field.contains(event.target)) setError(field, errorEl, '');
    }
  }

  async function onSubmit(event) {
    event.preventDefault();
    saveError.textContent = '';
    const projectName = cleanName(name.value);
    const n = Number(length.value);
    const a = allowed();
    const lengthOk = Number.isInteger(n) && n >= MIN_LENGTH && n <= MAX_LENGTH;
    const { valid, invalid } = parseCodes(earlierText.value, n, a);

    const messages = [
      projectName ? '' : 'Give the lock a name.',
      lengthOk ? '' : `Enter a number from ${MIN_LENGTH} to ${MAX_LENGTH}.`,
      a.length ? '' : 'Pick at least one digit.',
      // Only judge the codes once the digits they are checked against are valid.
      lengthOk && a.length && invalid.length
        ? `These do not fit ${plural(n, 'digit')} using ${describeDigits(a)}: ${listSome(invalid)}.`
        : '',
    ];
    fields.forEach(([field, errorEl], i) => setError(field, errorEl, messages[i]));
    const firstBad = messages.findIndex(Boolean);
    if (firstBad !== -1) {
      if (fields[firstBad][0] === earlierText) earlierPanel.open = true;
      // Focus reads out the field's label and its error.
      (fields[firstBad][0] === digits ? boxes[0] : fields[firstBad][0]).focus();
      return;
    }

    submit.disabled = true;
    try {
      const now = Date.now();
      const project = {
        id: crypto.randomUUID(), name: projectName, length: n, allowed: a, order: order.value(),
        status: 'active', solvedCode: null, solvedAt: null, createdAt: now, updatedAt: now,
      };
      await db.saveProject(project);
      if (valid.length) await db.addAttempts(project.id, valid, 'earlier');
      await generateNext(project, new Set(valid));
      // Ask the browser not to clear this site's data when space runs low.
      navigator.storage?.persist?.().catch(() => {});
      location.hash = `#/project/${encodeURIComponent(project.id)}`;
    } catch (err) {
      saveError.textContent = err.message;
      submit.disabled = false;
    }
  }

  updateCount();
  const heading = firstTime
    ? [pitch, h('h2', { class: 'form-title' }, 'Describe your lock')]
    : [h('h1', { tabindex: '-1' }, 'New lock')];
  return {
    title: firstTime ? null : 'New lock',
    el: h('section', { class: 'stack' },
      ...heading,
      h('form', { class: 'card stack', oninput: onInput, onsubmit: onSubmit, novalidate: true },
        h('div', { class: 'field' }, h('label', { for: 'name' }, 'Name'), name, nameError),
        h('div', { class: 'field' }, h('label', { for: 'length' }, 'Number of digits'), length, lengthError),
        digits,
        count,
        order.el,
        earlierPanel,
        saveError,
        submit),
      firstTime ? pitchMore : null),
  };
}

// ---------- start

privacy.addEventListener('close', () => db.setSetting('privacySeen', true).catch(() => {}));

sidebarToggle.addEventListener('click', () => {
  setSidebar(!document.body.classList.contains('sidebar-open'));
});
document.getElementById('scrim').addEventListener('click', () => setSidebar(false));
document.addEventListener('keydown', (event) => {
  const overlaid = narrow.matches && document.body.classList.contains('sidebar-open');
  if (event.key === 'Escape' && overlaid && !privacy.open) {
    setSidebar(false);
    sidebarToggle.focus();
  }
});
// The panel starts closed on every visit, so the lock gets the whole screen.
narrow.addEventListener('change', () => setSidebar(false));
setSidebar(false);

window.addEventListener('hashchange', route);
await route();

try {
  if (!(await db.getSetting('privacySeen'))) privacy.showModal();
} catch {
  // Storage is unavailable; the page already says so.
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {
    // Offline use is a bonus; the app works without it.
  });
}
