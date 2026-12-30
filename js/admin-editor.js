/* ==========================================================================
   admin-editor.js  –  runs on admin/editor.html: create or edit ONE guide

   The page address decides which guide:
     editor.html           a brand-new guide
     editor.html?id=…      an existing guide

   There are two ways to look at a guide:
     Canvas  every step is a box you can drag and connect (flow-canvas.js).
             Selecting a box opens its form in a panel on the right.
     List    the steps as a numbered list, with the form beside it.
             This is the only view on phones.

   How this file is organised:
     1. Loading the guide
     2. The top bar            (save, publish, preview)
     3. Undo and redo
     4. The toolbar and the canvas
     5. The list on the left   (guide details, steps, checks)
     6. The forms              (one per kind of step)
     7. Small form-building helpers

   The guide being edited lives in the variable "guide". Typing in a form
   changes "guide" straight away; nothing reaches the database until the
   admin presses Save draft or Publish.
   ========================================================================== */
(function () {
  'use strict';

  const { el, clear, slugify, debounce, queryParam, formatDateTime, safeUrl, externalLink } = YLN.util;
  const { confirm, toast } = YLN.admin;
  const adminStore = YLN.adminStore;
  const engine = YLN.engine;

  const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

  let guide = null; // { id, slug, title, summary, definition: { start, steps } }
  let selected = 'details'; // 'details', 'map', 'checks', 'history', 'ai', the id of a step, or '' (nothing: canvas only)
  const PANELS = ['details', 'checks', 'history', 'ai']; // the panels that are not a step
  let view = 'canvas'; // 'canvas' or 'list' (phones always get the list)
  let canvas = null; // the canvas, created the first time it is shown
  let unsaved = false; // are there changes that have not been saved?
  let autoSlug = false; // keep the web address in step with the title (new guides only)
  let publishedAt = null; // when the guide was last published (null = never)
  let savedAt = null;
  let problems = []; // result of the automatic checks
  let aiTouched = false; // has AI-written text been accepted since the last save? (goes into the history)
  let saveNote = ''; // a note for the history, sent with the next save (for example "Restored version 3")

  const app = document.getElementById('app');
  const main = document.getElementById('editor-main');
  const side = document.getElementById('side-list');
  const nameText = document.getElementById('guide-name-text');
  const statusLine = document.getElementById('save-status');
  const layout = document.getElementById('editor-layout');
  const sideBox = document.getElementById('editor-side');
  const canvasArea = document.getElementById('canvas-area');
  const viewBar = document.getElementById('view-bar');

  /* The canvas needs room, so it is only offered on tablets and computers. */
  const wideScreen = window.matchMedia('(min-width: 56rem)');
  const VIEW_KEY = 'yln-editor-view'; // remembers Canvas or List in this browser

  function canvasShown() {
    return wideScreen.matches && view === 'canvas';
  }

  YLN.admin.start({ app: app, onReady: load });

  /* Shortcut: the steps of the guide being edited. */
  function flow() {
    return guide.definition;
  }

  /* ======================================================================
     1. LOADING
     ====================================================================== */

  async function load() {
    const id = queryParam('id');
    try {
      if (id) {
        const saved = await adminStore.getFlow(id);
        if (!saved) return showMissing();
        guide = { id: saved.id, slug: saved.slug, title: saved.title, summary: saved.summary || '', definition: engine.cleanFlow(saved.definition) };
        savedAt = saved.updated_at;
        await loadPublishedState();
      } else {
        guide = { id: '', slug: '', title: '', summary: '', definition: engine.createFlow() };
        autoSlug = true;
      }
    } catch (error) {
      return showMissing(error.message);
    }

    try {
      if (window.localStorage.getItem(VIEW_KEY) === 'list') view = 'list';
    } catch (error) {
      /* storage is blocked: just use the canvas */
    }
    /* An existing guide opens on the bare canvas; a new one asks for its title first. */
    if (id && canvasShown()) selected = '';

    document.getElementById('save-button').addEventListener('click', () => save());
    /* Clicking the guide's title opens its details, ready to type in. */
    document.getElementById('guide-name-button').addEventListener('click', () => {
      select('details');
      const field = main.querySelector('input');
      if (field) field.focus({ preventScroll: !canvasShown() });
    });
    document.getElementById('publish-button').addEventListener('click', publish);
    document.getElementById('preview-button').addEventListener('click', openPreview);
    document.getElementById('preview-close').addEventListener('click', () => document.getElementById('preview-dialog').close());

    /* Warn before leaving the page with unsaved work. */
    window.addEventListener('beforeunload', (event) => {
      if (unsaved) event.preventDefault();
    });
    /* Keyboard shortcuts: Ctrl+S saves, Ctrl+Z undoes, Ctrl+Y (or Ctrl+Shift+Z)
       redoes. On a Mac use Cmd instead of Ctrl. */
    document.addEventListener('keydown', (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        save();
        return;
      }
      /* While typing in a box, leave Ctrl+Z to the browser's own "undo typing". */
      const tag = event.target && event.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.querySelector('dialog[open]')) return;
      if (key === 'z' || key === 'y') {
        event.preventDefault();
        if (key === 'y' || event.shiftKey) redo();
        else undo();
      }
    });

    /* Zoom buttons in the corner of the canvas */
    document.getElementById('zoom-in').addEventListener('click', () => canvas.zoomBy(1.25));
    document.getElementById('zoom-out').addEventListener('click', () => canvas.zoomBy(0.8));
    document.getElementById('zoom-level').addEventListener('click', () => canvas.resetZoom());
    document.getElementById('zoom-fit').addEventListener('click', () => canvas.fit());

    /* Switch to the list automatically if the window becomes phone-sized. */
    wideScreen.addEventListener('change', renderAll);
    window.addEventListener('resize', fitToWindow);

    buildViewBar();
    runChecks();
    renderAll();
    recordNow(); // the starting point for Undo
  }

  function showMissing(message) {
    clear(app);
    app.appendChild(
      el('div', { class: 'empty-state' }, [
        el('h2', { text: 'This guide could not be opened' }),
        el('p', { text: message || 'It may have been deleted.' }),
        el('a', { class: 'btn btn-primary', href: 'index.html' }, 'Back to all guides'),
      ])
    );
  }

  async function loadPublishedState() {
    const all = await adminStore.listFlows();
    const mine = all.find((item) => item.id === guide.id);
    publishedAt = mine ? mine.published_at : null;
  }

  /* ======================================================================
     2. TOP BAR: save, publish, preview
     ====================================================================== */

  /* Call this whenever the admin changes anything. */
  function changed() {
    unsaved = true;
    historyPending = true;
    recordSoon();
    renderStatus();
    updateViewBar();
    refreshSoon();
  }

  /* Re-run the checks and redraw the list and the canvas, shortly after typing stops. */
  const refreshSoon = debounce(() => {
    runChecks();
    updateViewBar();
    renderSide();
    renderCanvas();
  }, 300);

  function runChecks() {
    problems = engine.validateFlow(flow());
  }

  function renderStatus() {
    nameText.textContent = guide.title.trim() || 'Untitled guide';
    document.title = (guide.title.trim() || 'New guide') + ' – Admin – Your Legal Navigator';

    let text;
    if (unsaved) text = 'Unsaved changes';
    else if (!guide.id) text = 'Not saved yet';
    else text = 'Draft saved ' + formatDateTime(savedAt);

    if (!publishedAt) text += ' · Not published';
    else if (unsaved || String(savedAt) > String(publishedAt)) text += ' · Published version is older (' + formatDateTime(publishedAt) + ')';
    else text += ' · Published';

    statusLine.textContent = text;
    statusLine.classList.toggle('save-status-unsaved', unsaved);
  }

  /* Save the draft. Returns true if it worked. */
  async function save() {
    guide.title = guide.title.trim();
    if (!guide.title) {
      select('details');
      toast('Give the guide a title before saving.', 'error');
      return false;
    }
    if (!guide.slug) guide.slug = slugify(guide.title);
    if (!SLUG_PATTERN.test(guide.slug)) {
      select('details');
      toast('The web address can only use lowercase letters, numbers and dashes.', 'error');
      return false;
    }

    try {
      const saved = await adminStore.saveFlow(
        { id: guide.id || undefined, slug: guide.slug, title: guide.title, summary: guide.summary, definition: flow() },
        { note: saveNote, aiAssisted: aiTouched } // recorded in the history
      );
      aiTouched = false;
      saveNote = '';
      if (!guide.id) {
        guide.id = saved.id;
        /* Put the new guide's id in the address bar, so a reload reopens it. */
        window.history.replaceState(null, '', 'editor.html?id=' + encodeURIComponent(saved.id));
      }
      savedAt = saved.updated_at;
      unsaved = false;
      autoSlug = false;
      renderStatus();
      toast('Draft saved.');
      if (selected === 'history') renderMain(); // show the new entry
      return true;
    } catch (error) {
      toast(error.message, 'error');
      return false;
    }
  }

  async function publish() {
    runChecks();
    const errors = problems.filter((problem) => problem.level === 'error');
    if (errors.length) {
      select('checks');
      toast('Fix the ' + (errors.length === 1 ? 'problem' : errors.length + ' problems') + ' listed under Checks before publishing.', 'error');
      return;
    }

    /* The sign-off: the person publishing confirms they have checked the
       guide against its sources. Their answer is recorded in the history. */
    const noteBox = el('input', { class: 'input', type: 'text', id: 'publish-note', maxlength: '300', autocomplete: 'off' });
    const ok = await confirm({
      title: 'Publish this guide?',
      message: 'Your changes will be saved, and visitors will see this version straight away.',
      confirmLabel: 'Save and publish',
      content: [
        YLN.admin.sourceNotice(flow()),
        el('div', { class: 'field' }, [el('label', { for: 'publish-note', text: 'Note for the history (optional)' }), noteBox]),
      ],
      mustTick: YLN.admin.SIGN_OFF,
    });
    if (!ok) return;
    if (!(await save())) return;

    try {
      await adminStore.publishFlow(guide.id, { sourcesConfirmed: true, note: noteBox.value.trim() });
      await loadPublishedState();
      renderStatus();
      if (selected === 'history') renderMain();
      toast('Published. Visitors can now see this version.');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  /* Run the guide in a pop-up, exactly as a visitor would see it. */
  function openPreview() {
    showPreview(flow(), guide.title, 'Preview', 'This is how visitors will see the guide. Nothing you enter here is saved.');
  }

  /* Also used by the History panel, to look at an older version. */
  function showPreview(definition, title, heading, explanation) {
    const dialog = document.getElementById('preview-dialog');
    const root = document.getElementById('preview-root');
    document.getElementById('preview-title').textContent = heading;
    document.getElementById('preview-text').textContent = explanation;
    clear(root);
    YLN.runner.mount(root, engine.cleanFlow(definition), { title: title || 'Untitled guide', preview: true });
    dialog.showModal();
  }

  /* Put an older version (from the History panel) back into the editor.
     It arrives as an unsaved change: nothing is overwritten until Save is
     pressed, the history then gains a new version, and Undo takes it back. */
  async function restoreVersion(copy, label) {
    const now = { title: guide.title, slug: guide.slug, summary: guide.summary, definition: flow() };
    const then = { title: copy.title, slug: copy.slug, summary: copy.summary || '', definition: copy.definition };
    const changes = engine.diffFlows(now, then);
    if (!changes.length) return toast('That version is the same as what is in the editor now.');

    const shown = changes.slice(0, 8).map((change) => el('li', { text: change.text }));
    if (changes.length > 8) shown.push(el('li', { text: '… and ' + (changes.length - 8) + ' more.' }));
    const ok = await confirm({
      title: 'Restore ' + label + '?',
      message: 'This puts that version into the editor. Nothing is lost: it only becomes the new version when you press Save draft, the versions in between stay in the history, and Undo takes it back.',
      confirmLabel: 'Restore',
      content: [el('p', { class: 'field-hint', text: 'What will change in the editor:' }), el('ul', { class: 'history-change-list' }, shown)],
    });
    if (!ok) return;

    if (historyPending) recordNow();
    guide.title = then.title;
    guide.summary = then.summary;
    /* The web address is left alone if this guide is new and has none yet. */
    if (then.slug) guide.slug = then.slug;
    guide.definition = engine.cleanFlow(then.definition);
    saveNote = 'Restored ' + label + '.';
    changed();
    runChecks();
    recordNow();
    renderAll();
    toast('Restored into the editor. Press Save draft to keep it.');
  }

  /* ======================================================================
     3. UNDO AND REDO
     ----------------------------------------------------------------------
     After every change a copy of the whole guide is kept (as text). Undo
     simply goes back to the previous copy. Typing is grouped: a copy is
     taken when typing pauses, not for every letter.
     ====================================================================== */

  let history = []; // copies of the guide, oldest first
  let historyIndex = -1; // which copy matches what is on screen
  let historyPending = false; // has something changed since the last copy?

  function snapshot() {
    return JSON.stringify({ title: guide.title, slug: guide.slug, summary: guide.summary, definition: flow() });
  }

  /* Take a copy now. */
  function recordNow() {
    historyPending = false;
    const now = snapshot();
    if (now !== history[historyIndex]) {
      history = history.slice(0, historyIndex + 1); // a new change discards anything "redoable"
      history.push(now);
      if (history.length > 100) history.shift(); // keep the last 100 changes
      historyIndex = history.length - 1;
    }
    updateViewBar();
  }

  /* Take a copy once typing has paused for half a second. */
  const recordSoon = debounce(() => {
    if (historyPending) recordNow();
  }, 500);

  function undo() {
    if (historyPending) recordNow();
    if (historyIndex <= 0) return;
    historyIndex -= 1;
    restore('Undone.');
  }

  function redo() {
    if (historyPending) recordNow();
    if (historyIndex >= history.length - 1) return;
    historyIndex += 1;
    restore('Redone.');
  }

  /* Put an earlier copy of the guide back on screen. */
  function restore(message) {
    const copy = JSON.parse(history[historyIndex]);
    guide.title = copy.title;
    guide.slug = copy.slug;
    guide.summary = copy.summary;
    guide.definition = engine.cleanFlow(copy.definition);
    history[historyIndex] = snapshot();
    unsaved = true;
    runChecks();
    renderAll();
    toast(message);
  }

  /* ======================================================================
     4. THE TOOLBAR AND THE CANVAS
     ====================================================================== */

  const bar = {}; // the parts of the toolbar that change (filled in by buildViewBar)

  /* Build the toolbar once. updateViewBar() then shows, hides and
     enables its parts as things change. */
  function buildViewBar() {
    const smallButton = (label, title, onclick) => el('button', { type: 'button', class: 'btn btn-secondary btn-small', title: title, onclick: onclick }, label);

    bar.canvasTab = el('button', { type: 'button', class: 'view-tab', onclick: () => setView('canvas') }, 'Canvas');
    bar.listTab = el('button', { type: 'button', class: 'view-tab', onclick: () => setView('list') }, 'List');
    bar.viewSwitch = el('div', { class: 'view-switch', role: 'group', 'aria-label': 'How to show this guide' }, [bar.canvasTab, bar.listTab]);

    bar.add = el('div', { class: 'view-group', role: 'group', 'aria-label': 'Add a step' }, [
      el('span', { class: 'view-label', text: 'Add:' }),
      Object.keys(engine.STEP_TYPES).map(addButton),
    ]);

    bar.undo = smallButton('Undo', 'Undo the last change (Ctrl+Z)', undo);
    bar.redo = smallButton('Redo', 'Redo (Ctrl+Y)', redo);

    bar.tidy = smallButton('Tidy up', 'Line all the boxes up neatly', () => {
      canvas.tidy();
      changed();
      recordNow();
    });
    bar.details = smallButton('Guide details', 'Title, web address and description', () => select(selected === 'details' ? '' : 'details'));
    bar.checksBadge = el('span', { class: 'badge' });
    bar.checks = el('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => select(selected === 'checks' ? '' : 'checks') }, ['Checks', bar.checksBadge]);
    bar.history = smallButton('History', 'Who changed what, and earlier versions', () => select(selected === 'history' ? '' : 'history'));
    bar.ai = smallButton('AI assistant', 'Draft, improve or review this guide with the AI assistant', () => select(selected === 'ai' ? '' : 'ai'));
    bar.canvasOnly = el('div', { class: 'view-group view-group-end' }, [bar.tidy, bar.details, bar.checks, bar.history, bar.ai]);

    [bar.viewSwitch, bar.add, el('div', { class: 'view-group' }, [bar.undo, bar.redo]), bar.canvasOnly].forEach((part) => viewBar.appendChild(part));
  }

  function updateViewBar() {
    if (!bar.undo) return; // not built yet
    const showCanvas = canvasShown();
    bar.viewSwitch.hidden = !wideScreen.matches;
    bar.canvasTab.setAttribute('aria-pressed', showCanvas ? 'true' : 'false');
    bar.listTab.setAttribute('aria-pressed', showCanvas ? 'false' : 'true');
    bar.add.hidden = !showCanvas;
    bar.canvasOnly.hidden = !showCanvas;
    bar.undo.disabled = historyIndex <= 0 && !historyPending;
    bar.redo.disabled = historyPending || historyIndex >= history.length - 1;
    bar.details.setAttribute('aria-pressed', selected === 'details' ? 'true' : 'false');
    bar.checks.setAttribute('aria-pressed', selected === 'checks' ? 'true' : 'false');
    bar.history.setAttribute('aria-pressed', selected === 'history' ? 'true' : 'false');
    bar.ai.setAttribute('aria-pressed', selected === 'ai' ? 'true' : 'false');

    const errorCount = problems.filter((problem) => problem.level === 'error').length;
    const warningCount = problems.length - errorCount;
    bar.checksBadge.className = 'badge ' + (errorCount ? 'badge-error' : warningCount ? 'badge-changed' : 'badge-live');
    bar.checksBadge.textContent = errorCount ? errorCount + ' to fix' : warningCount ? warningCount + ' to check' : 'All good';
  }

  function setView(name) {
    view = name;
    try {
      window.localStorage.setItem(VIEW_KEY, name);
    } catch (error) {
      /* storage is blocked: the choice just will not be remembered */
    }
    renderAll();
    if (canvasShown() && engine.findStep(flow(), selected)) canvas.reveal(selected);
  }

  /* One "Add" button per kind of step. Click it to add the step in the
     middle of the canvas, or drag it to the exact place you want. */
  function addButton(type) {
    const label = engine.STEP_TYPES[type].label;
    const button = el('button', { type: 'button', class: 'add-chip add-chip-' + type, title: 'Click to add, or drag onto the canvas. ' + engine.STEP_TYPES[type].help }, label);
    let drag = null; // set while the button is being dragged
    let skipClick = false;

    button.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      drag = { x: event.clientX, y: event.clientY, ghost: null };
      button.setPointerCapture(event.pointerId);
    });
    button.addEventListener('pointermove', (event) => {
      if (!drag) return;
      if (!drag.ghost) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
        /* A small copy of the button that follows the pointer. */
        drag.ghost = el('div', { class: 'add-ghost add-chip-' + type, 'aria-hidden': 'true' }, label);
        document.body.appendChild(drag.ghost);
      }
      drag.ghost.style.left = event.clientX + 'px';
      drag.ghost.style.top = event.clientY + 'px';
      drag.ghost.classList.toggle('add-ghost-ok', canvas.contains(event.clientX, event.clientY));
    });
    const finish = (event, cancelled) => {
      const done = drag;
      drag = null;
      if (!done) return;
      /* The browser normally follows this with a "click". We have dealt with
         the press here already, so ignore that click. (Handling it here is
         more reliable on touch screens, which sometimes skip the click.) */
      skipClick = true;
      window.setTimeout(() => (skipClick = false), 400);
      if (cancelled) {
        if (done.ghost) done.ghost.remove();
        return;
      }
      if (!done.ghost) {
        /* Not dragged: a plain press. Add the step in the middle of the canvas. */
        if (button.contains(document.elementFromPoint(event.clientX, event.clientY))) addStepAt(type, canvas.centreSpot());
        return;
      }
      done.ghost.remove();
      if (!canvas.contains(event.clientX, event.clientY)) return; // dropped outside the canvas: do nothing
      const point = canvas.toCanvas(event.clientX, event.clientY);
      addStepAt(type, { x: Math.round((point.x - YLN.flowCanvas.NODE_WIDTH / 2) / 10) * 10, y: Math.round((point.y - 30) / 10) * 10 });
    };
    button.addEventListener('pointerup', (event) => finish(event, false));
    button.addEventListener('pointercancel', (event) => finish(event, true));
    /* Pressing Enter or Space on the button also arrives as a "click". */
    button.addEventListener('click', () => {
      if (skipClick) return;
      addStepAt(type, canvas.centreSpot());
    });
    return button;
  }

  /* Add a step to the guide (and optionally place its box on the canvas). */
  function addStep(type, position) {
    const step = engine.createStep(type);
    if (position) step.pos = { x: position.x, y: position.y };
    /* In the numbered list, the new step goes straight after the one being edited. */
    const index = flow().steps.findIndex((item) => item.id === selected);
    if (index >= 0) flow().steps.splice(index + 1, 0, step);
    else flow().steps.push(step);
    if (!flow().start) flow().start = step.id;
    changed();
    runChecks();
    return step;
  }

  function addStepAt(type, position) {
    const step = addStep(type, position);
    recordNow();
    select(step.id);
  }

  /* Draw the canvas (creating it the first time). */
  function renderCanvas() {
    if (!canvasShown()) return;
    if (!canvas) {
      canvas = YLN.flowCanvas.create(document.getElementById('canvas-holder'), {
        getFlow: flow,
        getProblems: () => problems,
        getSelected: () => selected,
        /* A box was chosen ('' = the background was clicked). */
        onSelect: (id, fromKeyboard) => {
          if (id === selected) return;
          select(id, !fromKeyboard);
        },
        /* The canvas moved a box, or added or removed an arrow. */
        onChange: (kind) => {
          changed();
          if (kind !== 'nudge') recordNow(); // arrow-key moves are grouped, like typing
          if (kind === 'connect' || kind === 'disconnect') {
            runChecks();
            updateViewBar();
            renderMain(); // the form may be showing the "go to" menu that just changed
          }
        },
        /* An arrow was dropped on empty space: create a step there and connect to it. */
        onDropConnection: (drop) => {
          chooseStepType(
            (step) => {
              drop.port.owner[drop.port.property] = step.id;
              runChecks();
              select(step.id);
            },
            null,
            drop.position
          );
        },
        onDeleteStep: deleteStep,
        onView: (zoom) => (document.getElementById('zoom-level').textContent = Math.round(zoom * 100) + '%'),
      });
    }
    document.getElementById('canvas-empty').hidden = flow().steps.length > 0;
    canvas.render();
  }

  /* ======================================================================
     5. THE LIST ON THE LEFT
     ====================================================================== */

  function renderAll() {
    const showCanvas = canvasShown();
    /* If the selected step has gone (for example after Undo), fall back:
       the list view always shows a form, the canvas can show none. */
    const known = PANELS.includes(selected) || (selected === 'map' && !showCanvas) || engine.findStep(flow(), selected);
    if (!known) selected = showCanvas ? '' : 'details';
    app.classList.toggle('editor-app-canvas', showCanvas);
    layout.classList.toggle('editor-layout-canvas', showCanvas);
    document.getElementById('main').classList.toggle('admin-main-wide', showCanvas);
    sideBox.hidden = showCanvas;
    canvasArea.hidden = !showCanvas;
    renderStatus();
    updateViewBar();
    fitToWindow();
    renderSide();
    renderMain();
    renderCanvas();
  }

  /* In the canvas view, make the editor exactly fill the window below the
     site header, so the page itself does not need scrolling and the mouse
     wheel is free to move around the canvas. (css/admin.css uses the value.) */
  function fitToWindow() {
    if (!canvasShown()) return;
    const top = app.getBoundingClientRect().top + window.scrollY;
    app.style.setProperty('--editor-height', Math.max(0, window.innerHeight - top - 16) + 'px');
  }

  /* Show a different part of the guide in the form area.
     what: 'details', 'checks', 'map', the id of a step, or '' to close the panel. */
  function select(what, keepFocus) {
    selected = what;
    updateViewBar();
    renderSide();
    renderMain();
    renderCanvas();
    if (canvasShown() && engine.findStep(flow(), what)) canvas.reveal(what);
    if (!keepFocus) {
      const heading = main.querySelector('h2');
      if (heading) heading.focus({ preventScroll: true });
      /* On a phone the form is below the list, so bring it into view. */
      if (window.matchMedia('(max-width: 56rem)').matches) main.scrollIntoView({ block: 'start' });
    }
  }

  function sideButton(view, content) {
    return el('button', { type: 'button', class: 'side-item', 'aria-current': selected === view ? 'true' : null, onclick: () => select(view) }, content);
  }

  function renderSide() {
    clear(side);
    const errorCount = problems.filter((problem) => problem.level === 'error').length;
    const warningCount = problems.length - errorCount;

    /* Top of the list: things about the whole guide */
    side.appendChild(sideButton('details', el('span', { class: 'side-title', text: 'Guide details' })));
    /* Phones have no canvas, so they get a simple read-only map instead. */
    if (!wideScreen.matches) side.appendChild(sideButton('map', el('span', { class: 'side-title', text: 'Map' })));
    side.appendChild(
      sideButton('checks', [
        el('span', { class: 'side-title', text: 'Checks' }),
        errorCount ? el('span', { class: 'badge badge-error', text: errorCount + ' to fix' }) : null,
        !errorCount && warningCount ? el('span', { class: 'badge badge-changed', text: warningCount + ' to check' }) : null,
        !problems.length ? el('span', { class: 'badge badge-live', text: 'All good' }) : null,
      ])
    );

    side.appendChild(sideButton('history', el('span', { class: 'side-title', text: 'History' })));
    side.appendChild(sideButton('ai', el('span', { class: 'side-title', text: 'AI assistant' })));

    /* Then every step, in order */
    side.appendChild(
      el('div', { class: 'side-heading-row' }, [
        el('h2', { class: 'side-heading', text: 'Steps' }),
        el('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => chooseStepType((step) => select(step.id)) }, '+ Add a step'),
      ])
    );
    const list = el('ol', { class: 'side-steps' });
    flow().steps.forEach((step, index) => {
      const stepProblems = problems.filter((problem) => problem.stepId === step.id);
      const hasError = stepProblems.some((problem) => problem.level === 'error');
      list.appendChild(
        el(
          'li',
          {},
          sideButton(step.id, [
            el('span', { class: 'side-number', text: index + 1 + '.' }),
            el('span', { class: 'side-text' }, [
              el('span', { class: 'side-type side-type-' + step.type, text: engine.STEP_TYPES[step.type].label + (step.id === flow().start ? ' · first step' : '') }),
              el('span', { class: 'side-title', text: step.title || 'Untitled step' }),
            ]),
            stepProblems.length
              ? el('span', { class: 'side-flag ' + (hasError ? 'side-flag-error' : 'side-flag-warning'), title: hasError ? 'Has a problem to fix' : 'Has something to check' }, [
                  el('span', { 'aria-hidden': 'true', text: '!' }),
                  el('span', { class: 'sr-only', text: hasError ? ' (has a problem to fix)' : ' (has something to check)' }),
                ])
              : null,
          ])
        )
      );
    });
    side.appendChild(list);
  }

  /* Pop-up asking which kind of step to add. Calls onCreated(step) afterwards.
     position (optional) is where to put its box on the canvas. */
  function chooseStepType(onCreated, onCancel, position) {
    let created = false;
    const dialog = el('dialog', { 'aria-labelledby': 'add-step-title' }, [
      el('h2', { id: 'add-step-title', text: 'What kind of step?' }),
      el(
        'div',
        { class: 'type-choices' },
        Object.keys(engine.STEP_TYPES).map((type) =>
          el(
            'button',
            {
              type: 'button',
              class: 'type-choice',
              onclick: () => {
                const step = addStep(type, position);
                created = true;
                dialog.close();
                onCreated(step);
                recordNow();
              },
            },
            [el('strong', { text: engine.STEP_TYPES[type].label }), el('span', { text: engine.STEP_TYPES[type].help })]
          )
        )
      ),
      el('div', { class: 'dialog-actions' }, el('button', { type: 'button', class: 'btn btn-secondary', onclick: () => dialog.close() }, 'Cancel')),
    ]);
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (!created && onCancel) onCancel();
    });
    document.body.appendChild(dialog);
    dialog.showModal();
  }

  /* ======================================================================
     6. THE FORMS
     ----------------------------------------------------------------------
     In the list view the form fills the right of the page. In the canvas
     view the same form sits in a panel beside the canvas, and the panel
     closes when nothing is selected.
     ====================================================================== */

  function renderMain() {
    clear(main);
    const showCanvas = canvasShown();
    const step = engine.findStep(flow(), selected);
    if (showCanvas && !step && !PANELS.includes(selected)) selected = '';

    const open = !showCanvas || selected !== '';
    main.hidden = !open;
    layout.classList.toggle('editor-layout-panel', showCanvas && open);
    if (!open) return;
    if (showCanvas) {
      main.appendChild(
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-quiet btn-small panel-close',
            onclick: () => {
              const id = selected;
              select('', true);
              canvas.focus(id); // keyboard users carry on from the box they were editing
            },
          },
          'Close'
        )
      );
    }

    if (selected === 'map') renderMap();
    else if (selected === 'checks') renderChecks();
    else if (selected === 'history') YLN.history.render(main, historyContext());
    else if (selected === 'ai') YLN.assistant.renderPanel(main, assistantContext());
    else if (step) renderStep(step);
    else {
      selected = 'details';
      renderDetails();
    }
  }

  function heading(text) {
    return el('h2', { class: 'editor-heading', tabindex: '-1', text: text });
  }

  /* ---- Guide details ---- */
  function renderDetails() {
    main.appendChild(heading('Guide details'));

    const address = el('span', { class: 'field-hint' });
    const showAddress = () => (address.textContent = 'Visitors will open it at: flow.html?flow=' + (guide.slug || '…'));

    const slugField = textField({
      label: 'Web address name',
      hint: 'Lowercase letters, numbers and dashes only, for example small-claims. If you change this on a published guide, old links stop working once you publish again.',
      value: guide.slug,
      onInput: (value) => {
        guide.slug = value.trim();
        autoSlug = false;
        showAddress();
        changed();
      },
    });

    main.appendChild(
      textField({
        label: 'Title',
        hint: 'Shown on the home page and above every step.',
        value: guide.title,
        maxlength: 200,
        onInput: (value) => {
          guide.title = value;
          if (autoSlug) {
            guide.slug = slugify(value);
            slugField.querySelector('input').value = guide.slug;
            showAddress();
          }
          changed();
        },
      })
    );
    main.appendChild(slugField);
    slugField.appendChild(address);
    showAddress();

    main.appendChild(
      textField({
        label: 'Short description',
        hint: 'One or two sentences shown under the title on the home page.',
        value: guide.summary,
        multiline: true,
        rows: 3,
        maxlength: 500,
        onInput: (value) => {
          guide.summary = value;
          changed();
        },
      })
    );

    main.appendChild(
      selectField({
        label: 'First step',
        hint: 'The step visitors see when they open the guide.',
        value: flow().start,
        options: [{ value: '', label: 'Choose a step…' }].concat(
          flow()
            .steps.filter((step) => step.type !== 'branch')
            .map((step) => ({ value: step.id, label: stepName(step) }))
        ),
        onChange: (value) => {
          flow().start = value;
          changed();
          recordNow();
          renderCanvas();
        },
      })
    );
  }

  /* ---- Map ---- */
  function renderMap() {
    main.appendChild(heading('Map of this guide'));
    main.appendChild(
      el('p', { class: 'field-hint', text: 'Each box is a step and each arrow is a path a visitor can take. Select a box to edit that step. Dashed arrows lead back to an earlier step.' })
    );
    const box = el('div', { class: 'map-scroll', tabindex: '0', role: 'region', 'aria-label': 'Map, scrolls sideways' });
    main.appendChild(box);
    YLN.flowMap.render(box, flow(), { onSelect: (id) => select(id) });
  }

  /* ---- Checks ---- */
  function renderChecks() {
    runChecks();
    main.appendChild(heading('Checks'));
    main.appendChild(el('p', { class: 'field-hint', text: 'The guide is checked automatically as you work. Problems must be fixed before you can publish.' }));

    if (!problems.length) {
      main.appendChild(el('p', { class: 'notice notice-success checks-ok', text: 'No problems found. Use Preview to try the guide before you publish.' }));
    }

    const group = (level, title) => {
      const items = problems.filter((problem) => problem.level === level);
      if (!items.length) return;
      main.appendChild(el('h3', { class: 'checks-title', text: title + ' (' + items.length + ')' }));
      const list = el('ul', { class: 'checks-list checks-' + level });
      items.forEach((problem) => {
        const step = engine.findStep(flow(), problem.stepId);
        list.appendChild(
          el(
            'li',
            {},
            el('button', { type: 'button', class: 'check-item', onclick: () => select(step ? step.id : 'details') }, [
              el('span', { class: 'check-where', text: step ? stepName(step) : 'Guide details' }),
              el('span', { text: problem.message }),
            ])
          )
        );
      });
      main.appendChild(list);
    };
    group('error', 'Fix before publishing');
    group('warning', 'Worth checking');
    renderSourceChecks();
  }

  /* The lower half of Checks: how well the guide is backed by sources.
     These never block publishing. The person publishing signs them off. */
  function renderSourceChecks() {
    const summary = engine.sourceSummary(flow());
    main.appendChild(el('h3', { class: 'checks-title', text: 'Sources' }));
    main.appendChild(
      el('p', { class: 'field-hint', text: 'Where the information in each step comes from. Only admins see sources: they are never shown to visitors. These points do not stop you publishing, but you are asked to confirm the sources when you publish.' })
    );
    if (!summary.missing.length && !summary.unchecked.length && !summary.unmatched.length) {
      main.appendChild(el('p', { class: 'notice notice-success', text: 'Every step has a source (or is marked as not needing one), and every source is ticked as checked.' }));
      return;
    }
    const list = (title, items) => {
      if (!items.length) return;
      main.appendChild(el('p', { class: 'checks-subtitle', text: title + ' (' + items.length + ')' }));
      main.appendChild(
        el(
          'ul',
          { class: 'checks-list checks-sources' },
          items.map((item) =>
            el(
              'li',
              {},
              el('button', { type: 'button', class: 'check-item', onclick: () => select(item.step.id) }, [
                el('span', { class: 'check-where', text: stepName(item.step) }),
                item.source ? el('span', { text: item.source.title || item.source.url || 'Untitled source' }) : null,
              ])
            )
          )
        )
      );
    };
    list('Steps with no source yet', summary.missing.map((step) => ({ step: step })));
    list('Sources added by the AI where the passage was not found on the page', summary.unmatched);
    list('Sources nobody has ticked as checked', summary.unchecked);
  }

  /* ---- What the History and AI panels need from the editor ---- */

  function historyContext() {
    return {
      flowId: guide.id,
      hasStep: (id) => !!engine.findStep(flow(), id),
      openStep: (id) => select(id),
      preview: (copy, label) => showPreview(copy.definition, copy.title, 'Preview of an earlier version', label + '. Nothing you enter here is saved.'),
      restore: restoreVersion,
    };
  }

  function assistantContext() {
    return {
      guide: () => guide,
      ui: { textField: textField, selectField: selectField, listEditor: listEditor },
      changed: changed,
      refresh: () => {
        /* Redraw only if an assistant screen is showing, and never while typing in it. */
        if (selected === 'ai' || engine.findStep(flow(), selected)) renderMain();
      },
      hasStep: (id) => !!engine.findStep(flow(), id),
      openStep: (id) => select(id),
      stepName: (id) => stepName(engine.findStep(flow(), id)),
      applyDraft: applyDraft,
      applySuggestion: applySuggestion,
    };
  }

  /* Put a full draft written by the AI assistant on the canvas. */
  function applyDraft(draft) {
    if (historyPending) recordNow();
    const briefing = flow().briefing; // keep the briefing the draft was made from
    const definition = engine.cleanFlow(draft.definition);
    if (!definition.steps.length) return toast('The assistant did not produce any usable steps. Please try again.', 'error');
    if (!engine.findStep(definition, definition.start)) definition.start = definition.steps[0].id;
    definition.briefing = briefing;
    guide.definition = definition;
    if (!guide.title.trim() && draft.title) {
      guide.title = draft.title;
      if (autoSlug) guide.slug = slugify(guide.title);
    }
    if (!guide.summary.trim() && draft.summary) guide.summary = draft.summary;
    aiTouched = true;
    selected = canvasShown() ? 'checks' : 'ai';
    changed();
    runChecks();
    recordNow();
    renderAll();
    if (canvasShown()) canvas.fit();
    toast('Draft written. Check every step against its sources. Undo brings back what was there.');
  }

  /* Accept the wording the AI assistant suggested for one step. */
  function applySuggestion(step, suggestion) {
    if (historyPending) recordNow();
    ['title', 'body', 'hint', 'template'].forEach((key) => {
      if (typeof step[key] === 'string' && suggestion[key]) step[key] = suggestion[key];
    });
    /* Add the sources it relied on, unless the step already has the same one. */
    (suggestion.sources || []).forEach((source) => {
      if (!step.sources.some((existing) => existing.url === source.url && existing.quote === source.quote)) step.sources.push(source);
    });
    Object.assign(step, engine.cleanFlow({ steps: [step] }).steps[0]);
    aiTouched = true;
    changed();
    runChecks();
    recordNow();
    renderAll();
    toast('Suggestion accepted. Check it against its sources.');
  }

  /* ---- One step ---- */
  function renderStep(step) {
    const steps = flow().steps;
    const index = steps.indexOf(step);
    const type = engine.STEP_TYPES[step.type];

    main.appendChild(
      el('div', { class: 'step-head' }, [
        el('div', {}, [heading('Step ' + (index + 1) + ': ' + type.label), el('p', { class: 'field-hint', text: type.help })]),
        el('div', { class: 'step-head-actions' }, [
          /* The order of the list only matters in the list view. */
          canvasShown() ? null : el('button', { type: 'button', class: 'btn btn-quiet btn-small', disabled: index === 0, onclick: () => moveStep(step, -1) }, 'Move up'),
          canvasShown() ? null : el('button', { type: 'button', class: 'btn btn-quiet btn-small', disabled: index === steps.length - 1, onclick: () => moveStep(step, 1) }, 'Move down'),
          el('button', { type: 'button', class: 'btn btn-quiet btn-small btn-quiet-danger', onclick: () => deleteStep(step) }, 'Delete step'),
        ]),
      ])
    );

    /* Change the kind of step, or make it the first step visitors see. */
    const isFirst = flow().start === step.id;
    main.appendChild(
      el('div', { class: 'step-settings' }, [
        selectField({
          label: 'Kind of step',
          value: step.type,
          options: Object.keys(engine.STEP_TYPES).map((name) => ({ value: name, label: engine.STEP_TYPES[name].label })),
          onChange: (value, menu) => changeType(step, value, menu),
        }),
        isFirst ? el('p', { class: 'step-first', text: 'Visitors see this step first.' }) : null,
        !isFirst && step.type !== 'branch'
          ? el(
              'button',
              {
                type: 'button',
                class: 'btn btn-secondary btn-small',
                onclick: () => {
                  flow().start = step.id;
                  changed();
                  runChecks();
                  recordNow();
                  select(step.id, true);
                },
              },
              'Make this the first step'
            )
          : null,
      ])
    );

    /* Problems found in this step, shown right where they can be fixed. */
    const mine = problems.filter((problem) => problem.stepId === step.id);
    if (mine.length) {
      const hasError = mine.some((problem) => problem.level === 'error');
      main.appendChild(
        el('div', { class: 'notice ' + (hasError ? 'notice-error' : '') + ' step-problems' }, [
          el('strong', { text: hasError ? 'To fix in this step:' : 'Worth checking in this step:' }),
          el('ul', {}, mine.map((problem) => el('li', { text: problem.message }))),
        ])
      );
    }

    const form = el('div', { class: 'step-form' });
    main.appendChild(form);

    if (step.type === 'info') infoForm(form, step);
    if (step.type === 'question') questionForm(form, step);
    if (step.type === 'branch') branchForm(form, step);
    if (step.type === 'document') documentForm(form, step);
    if (step.type === 'outcome') outcomeForm(form, step);

    sourcesForm(form, step);
    YLN.assistant.renderStepHelper(form, assistantContext(), step);
  }

  /* ---- Sources: where the information in a step comes from ----
     Only admins see these. They are removed from the copy visitors get. */
  function sourcesForm(form, step) {
    const box = listEditor({
      title: 'Sources',
      hint: 'Where the information in this step comes from, so anyone can check it later. Only admins see this: sources are never shown to visitors.',
      items: step.sources,
      addLabel: '+ Add a source',
      itemName: 'Source',
      create: () => ({ title: '', url: '', quote: '', checked: false }),
      row: (source) => [
        source.added === 'ai' ? el('p', { class: 'source-origin' }, [el('span', { class: 'badge badge-ai', text: 'Added by the AI assistant' }), ' ', YLN.assistant.matchBadge(source)]) : null,
        textField({
          label: 'Name of the page or law',
          hint: 'For example: GOV.UK – Make a court claim for money',
          value: source.title,
          maxlength: 300,
          onInput: (value) => {
            source.title = value;
            changed();
          },
        }),
        textField({
          label: 'Web address',
          hint: 'Must start with https://',
          value: source.url,
          maxlength: 1000,
          inputType: 'url',
          onInput: (value) => {
            source.url = value.trim();
            changed();
          },
        }),
        safeUrl(source.url) ? el('p', { class: 'source-open' }, externalLink(safeUrl(source.url), 'Open this page in a new tab')) : null,
        textField({
          label: 'Passage relied on (optional)',
          hint: 'The exact words on that page that back up this step.',
          value: source.quote,
          maxlength: 2000,
          multiline: true,
          rows: 3,
          onInput: (value) => {
            source.quote = value;
            changed();
          },
        }),
        checkboxField({
          label: 'I have read this source and it supports this step',
          checked: source.checked,
          onChange: (value) => {
            source.checked = value;
            changed();
            recordNow();
          },
        }),
      ],
    });
    box.classList.add('sources-editor');
    if (!step.sources.length) {
      box.appendChild(
        checkboxField({
          label: 'This step does not need a source (for example, it only asks for a name)',
          checked: step.noSource === true,
          onChange: (value) => {
            if (value) step.noSource = true;
            else delete step.noSource;
            changed();
            recordNow();
          },
        })
      );
    }
    form.appendChild(box);
  }

  function moveStep(step, direction) {
    const steps = flow().steps;
    const index = steps.indexOf(step);
    steps.splice(index, 1);
    steps.splice(index + direction, 0, step);
    changed();
    recordNow();
    select(step.id, true);
  }

  /* Turn a step into a different kind of step (for example Information -> Question). */
  async function changeType(step, type, menu) {
    if (engine.hasTypeSpecificContent(step)) {
      const ok = await confirm({
        title: 'Change the kind of step?',
        message:
          'The title, the text and the box\'s place on the canvas are kept. Settings that only a ' + engine.STEP_TYPES[step.type].label + ' step has (such as options, rules, document text or links) will be removed.',
        confirmLabel: 'Change it',
        danger: true,
      });
      if (!ok) {
        menu.value = step.type; // cancelled: put the menu back
        return;
      }
    }
    engine.convertStep(step, type);
    if (type === 'branch' && flow().start === step.id) flow().start = ''; // visitors cannot start on a Branch
    changed();
    runChecks();
    recordNow();
    select(step.id, true);
  }

  /* Every arrow that points at a step: [{ step, label }] – "step" is where
     the arrow starts and "label" is the option or rule it belongs to. */
  function arrowsInto(step) {
    const found = [];
    flow().steps.forEach((other) => {
      if (other === step) return;
      engine.ports(other).forEach((port) => {
        if (port.owner[port.property] === step.id) found.push({ step: other, label: port.label });
      });
    });
    return found;
  }

  /* Delete a step, after spelling out exactly what will happen to its arrows. */
  async function deleteStep(step) {
    const number = flow().steps.indexOf(step) + 1;
    const incoming = arrowsInto(step);
    const leaving = engine.ports(step).filter((port) => engine.findStep(flow(), port.owner[port.property])).length;
    const content = [];

    if (incoming.length) {
      content.push(
        el('p', {
          text:
            incoming.length === 1
              ? 'One arrow leads to this step. It will be left unconnected, so you will need to connect it to another step:'
              : incoming.length + ' arrows lead to this step. They will be left unconnected, so you will need to connect each one to another step:',
        })
      );
      const shown = incoming.slice(0, 6);
      const items = shown.map((arrow) =>
        el('li', {}, [
          el('strong', { text: 'Step ' + (flow().steps.indexOf(arrow.step) + 1) }),
          ' “' + shorten(arrow.step.title || 'Untitled step', 50) + '” – ' + shorten(arrow.label || 'Continue', 40),
        ])
      );
      if (incoming.length > shown.length) items.push(el('li', { text: 'and ' + (incoming.length - shown.length) + ' more' }));
      content.push(el('ul', {}, items));
    } else {
      content.push(el('p', { text: 'No arrows lead to this step, so no other step is affected.' }));
    }
    if (leaving) {
      content.push(
        el('p', {
          text:
            leaving === 1
              ? 'The arrow leaving this step is removed with it. The step it points to stays where it is.'
              : 'The ' + leaving + ' arrows leaving this step are removed with it. The steps they point to stay where they are.',
        })
      );
    }
    if (flow().start === step.id) content.push(el('p', { text: 'This is the first step, so you will also need to choose a new first step.' }));
    content.push(el('p', { class: 'dialog-note', text: 'Changed your mind afterwards? Click Undo.' }));

    const ok = await confirm({
      title: 'Delete step ' + number + '?',
      message: '“' + ((step.title || '').trim() || 'Untitled step') + '” (' + engine.STEP_TYPES[step.type].label + ') and everything written in it will be removed.',
      content: content,
      confirmLabel: 'Delete step',
      danger: true,
    });
    if (!ok) return;

    const steps = flow().steps;
    steps.splice(steps.indexOf(step), 1);
    /* Clear every path that pointed at the deleted step. The checks will then
       remind the admin to choose a new destination. */
    steps.forEach((other) => {
      if (other.next === step.id) other.next = '';
      if (other.otherwise === step.id) other.otherwise = '';
      (other.options || []).forEach((option) => option.next === step.id && (option.next = ''));
      (other.rules || []).forEach((rule) => rule.next === step.id && (rule.next = ''));
    });
    if (flow().start === step.id) flow().start = '';
    changed();
    runChecks();
    recordNow();
    select(canvasShown() ? '' : 'details');
  }

  /* Fields every kind of step has */
  function titleField(step, label, hint, onLeave) {
    return textField({
      label: label,
      hint: hint,
      value: step.title,
      maxlength: 300,
      onInput: (value) => {
        step.title = value;
        changed();
      },
      onLeave: onLeave,
    });
  }

  function bodyField(step, label) {
    const field = textField({
      label: label,
      hint: 'Leave a blank line between paragraphs. Start a line with "- " for a bullet point. **bold** makes bold text. [link text](https://example.org) makes a link.',
      value: step.body,
      multiline: true,
      rows: 8,
      maxlength: 10000,
      onInput: (value) => {
        step.body = value;
        changed();
      },
    });
    field.appendChild(answerChips(field.querySelector('textarea'), step));
    return field;
  }

  /* ---- Information step ---- */
  function infoForm(form, step) {
    form.appendChild(titleField(step, 'Heading', ''));
    form.appendChild(bodyField(step, 'Text'));
    form.appendChild(targetField('When the visitor presses Continue, go to', step, 'next', step));
  }

  /* ---- Question step ---- */
  function questionForm(form, step) {
    form.appendChild(
      titleField(step, 'Question', 'Write it the way you would ask a person, for example: How much do you want to claim?', () => {
        /* Suggest an answer name from the question the first time. */
        if (!step.answerKey && step.title.trim()) {
          step.answerKey = freeKey(engine.keyFromText(step.title));
          changed();
          renderMain();
        }
      })
    );
    form.appendChild(
      textField({
        label: 'Hint (optional)',
        hint: 'A short line of help shown under the question.',
        value: step.hint,
        maxlength: 500,
        onInput: (value) => {
          step.hint = value;
          changed();
        },
      })
    );
    form.appendChild(bodyField(step, 'Extra explanation (optional)'));

    form.appendChild(
      selectField({
        label: 'Kind of answer',
        value: step.answerType,
        options: Object.keys(engine.ANSWER_TYPES).map((type) => ({ value: type, label: engine.ANSWER_TYPES[type] })),
        onChange: (value) => {
          step.answerType = value;
          changed();
          runChecks();
          recordNow();
          renderMain();
          renderCanvas();
        },
      })
    );

    if (step.answerType === 'choice') {
      form.appendChild(
        listEditor({
          title: 'Options',
          hint: 'Each option can lead to a different step.',
          items: step.options,
          addLabel: '+ Add an option',
          itemName: 'Option',
          create: () => engine.newOption(''),
          row: (option) => [
            textField({
              label: 'Option text',
              value: option.label,
              maxlength: 300,
              onInput: (value) => {
                option.label = value;
                changed();
              },
            }),
            targetField('Then go to', option, 'next', step),
          ],
        })
      );
    } else {
      form.appendChild(
        checkboxField({
          label: 'The visitor must answer this question',
          checked: step.required,
          onChange: (value) => {
            step.required = value;
            changed();
          },
        })
      );
      form.appendChild(targetField('After the answer, go to', step, 'next', step));
    }

    form.appendChild(
      keyField(step, 'answerKey', 'Answer name', 'A short name for this answer. Use it in a Branch rule, or write {{' + (step.answerKey || 'answer_name') + '}} in any text or document to show the answer.')
    );
  }

  /* ---- Branch step ---- */
  function branchForm(form, step) {
    form.appendChild(titleField(step, 'Name of this branch', 'Only admins see this. For example: Is the amount over the limit?'));
    form.appendChild(
      el('p', { class: 'notice notice-info', text: 'Visitors never see a Branch step. Rules are checked from top to bottom, and the first rule that matches decides where the visitor goes next.' })
    );

    const answers = engine.answerDefinitions(flow());
    form.appendChild(
      listEditor({
        title: 'Rules',
        items: step.rules,
        addLabel: '+ Add a rule',
        itemName: 'Rule',
        create: () => ({ answerKey: answers.length ? answers[0].key : '', op: 'is', value: '', next: '' }),
        row: (rule) => {
          const answer = answers.find((item) => item.key === rule.answerKey);
          const isChoice = answer && answer.type === 'choice';
          const isNumber = answer && (answer.type === 'number' || answer.type === 'money');
          /* Only offer comparisons that make sense for this kind of answer. */
          const operators = Object.keys(engine.OPERATORS).filter((op) => (isChoice ? op === 'is' || op === 'is_not' : true));
          if (!operators.includes(rule.op)) rule.op = 'is';

          const answerOptions = answers.map((item) => ({ value: item.key, label: shorten(item.label || item.key, 50) + ' (' + item.key + ')' }));
          if (rule.answerKey && !answer) answerOptions.unshift({ value: rule.answerKey, label: '(missing answer: ' + rule.answerKey + ')' });
          if (!answers.length) answerOptions.unshift({ value: '', label: 'Add a Question step first' });

          return [
            selectField({
              label: 'If the answer to',
              value: rule.answerKey,
              options: answerOptions,
              onChange: (value) => {
                rule.answerKey = value;
                rule.value = '';
                changed();
                renderMain();
              },
            }),
            selectField({
              label: 'Comparison',
              value: rule.op,
              options: operators.map((op) => ({ value: op, label: engine.OPERATORS[op] })),
              onChange: (value) => {
                rule.op = value;
                changed();
              },
            }),
            isChoice
              ? selectField({
                  label: 'This option',
                  value: rule.value,
                  options: [{ value: '', label: 'Choose an option…' }].concat(answer.options.map((option) => ({ value: option.value, label: shorten(option.label, 60) }))),
                  onChange: (value) => {
                    rule.value = value;
                    changed();
                  },
                })
              : textField({
                  label: 'This value',
                  hint: isNumber ? 'Numbers only, for example 10000.' : '',
                  value: rule.value,
                  maxlength: 300,
                  onInput: (value) => {
                    rule.value = value;
                    changed();
                  },
                }),
            targetField('Then go to', rule, 'next', step),
          ];
        },
      })
    );
    form.appendChild(targetField('Otherwise (if no rule matches), go to', step, 'otherwise', step));
  }

  /* ---- Document step ---- */
  function documentForm(form, step) {
    form.appendChild(titleField(step, 'Heading', 'For example: Write your letter before claim'));
    form.appendChild(bodyField(step, 'Introduction shown above the form (optional)'));

    form.appendChild(
      listEditor({
        title: 'Details to ask for',
        hint: 'Extra information needed for the document, such as names and addresses. Answers from earlier questions can be used without asking again.',
        items: step.fields,
        addLabel: '+ Add a detail',
        itemName: 'Detail',
        create: () => ({ key: '', label: '', type: 'text', required: true, hint: '' }),
        row: (field) => [
          textField({
            label: 'Label',
            value: field.label,
            maxlength: 300,
            onInput: (value) => {
              field.label = value;
              changed();
            },
            onLeave: () => {
              if (!field.key && field.label.trim()) {
                field.key = freeKey(engine.keyFromText(field.label));
                changed();
                renderMain();
              }
            },
          }),
          selectField({
            label: 'Kind of answer',
            value: field.type,
            options: Object.keys(engine.ANSWER_TYPES)
              .filter((type) => type !== 'choice')
              .map((type) => ({ value: type, label: engine.ANSWER_TYPES[type] })),
            onChange: (value) => {
              field.type = value;
              changed();
            },
          }),
          textField({
            label: 'Hint (optional)',
            value: field.hint,
            maxlength: 500,
            onInput: (value) => {
              field.hint = value;
              changed();
            },
          }),
          keyField(field, 'key', 'Answer name', 'Write {{' + (field.key || 'answer_name') + '}} in the document to show this answer.'),
          checkboxField({
            label: 'The visitor must fill this in',
            checked: field.required,
            onChange: (value) => {
              field.required = value;
              changed();
            },
          }),
        ],
      })
    );

    form.appendChild(
      textField({
        label: 'Document name',
        hint: 'Used as the file name when a visitor downloads the document.',
        value: step.documentTitle,
        maxlength: 300,
        onInput: (value) => {
          step.documentTitle = value;
          changed();
        },
      })
    );

    const template = textField({
      label: 'Document text',
      hint: 'Write the document exactly as it should appear, line by line. Use the buttons below to drop in answers. If an answer is missing, visitors see a blank line to write on.',
      value: step.template,
      multiline: true,
      rows: 18,
      maxlength: 20000,
      onInput: (value) => {
        step.template = value;
        changed();
      },
    });
    template.appendChild(answerChips(template.querySelector('textarea'), null));
    form.appendChild(template);

    form.appendChild(targetField('After the document, go to', step, 'next', step));
  }

  /* ---- Outcome step ---- */
  function outcomeForm(form, step) {
    form.appendChild(titleField(step, 'Heading', 'The result in plain words, for example: You may be able to use the small claims process'));
    form.appendChild(bodyField(step, 'Text'));
    form.appendChild(
      listEditor({
        title: 'Useful links',
        hint: 'Official pages the visitor should go to next.',
        items: step.links,
        addLabel: '+ Add a link',
        itemName: 'Link',
        create: () => ({ label: '', url: '' }),
        row: (link) => [
          textField({
            label: 'Link text',
            value: link.label,
            maxlength: 300,
            onInput: (value) => {
              link.label = value;
              changed();
            },
          }),
          textField({
            label: 'Web address',
            hint: 'Must start with https://',
            value: link.url,
            maxlength: 1000,
            inputType: 'url',
            onInput: (value) => {
              link.url = value.trim();
              changed();
            },
          }),
        ],
      })
    );
  }

  /* ======================================================================
     7. FORM-BUILDING HELPERS
     ====================================================================== */

  let fieldNumber = 0;
  function nextId() {
    fieldNumber += 1;
    return 'editor-field-' + fieldNumber;
  }

  function shorten(text, max) {
    const value = String(text || '');
    return value.length > max ? value.slice(0, max - 1) + '…' : value;
  }

  /* "3. How much do you want to claim? (Question)" */
  function stepName(step) {
    return flow().steps.indexOf(step) + 1 + '. ' + shorten(step.title || 'Untitled step', 60) + ' (' + engine.STEP_TYPES[step.type].label + ')';
  }

  /* An answer name nobody else in this guide is using. */
  function freeKey(wanted) {
    const base = wanted || 'answer';
    const taken = engine
      .answerDefinitions(flow())
      .map((definition) => definition.key)
      .concat(engine.BUILT_IN_KEYS);
    let key = base;
    let number = 2;
    while (taken.includes(key)) {
      key = base + '_' + number;
      number += 1;
    }
    return key;
  }

  /* A labelled text box (one line, or several with multiline: true). */
  function textField(options) {
    const id = nextId();
    const hintId = id + '-hint';
    const attrs = { id: id, 'aria-describedby': options.hint ? hintId : null, maxlength: options.maxlength || null };
    const input = options.multiline
      ? el('textarea', Object.assign({ class: 'textarea', rows: options.rows || 4 }, attrs))
      : el('input', Object.assign({ class: 'input', type: options.inputType || 'text', autocomplete: 'off' }, attrs));
    input.value = options.value || '';
    input.addEventListener('input', () => options.onInput(input.value));
    if (options.onLeave) input.addEventListener('change', options.onLeave);
    return el('div', { class: 'field' }, [
      el('label', { for: id, text: options.label }),
      options.hint ? el('p', { class: 'field-hint', id: hintId, text: options.hint }) : null,
      input,
    ]);
  }

  /* A labelled drop-down menu. options.options = [{ value, label }] */
  function selectField(options) {
    const id = nextId();
    const hintId = id + '-hint';
    const select = el('select', { class: 'select', id: id, 'aria-describedby': options.hint ? hintId : null });
    options.options.forEach((option) => select.appendChild(el('option', { value: option.value, text: option.label })));
    select.value = options.value || '';
    select.addEventListener('change', () => options.onChange(select.value, select));
    return el('div', { class: 'field' }, [
      el('label', { for: id, text: options.label }),
      options.hint ? el('p', { class: 'field-hint', id: hintId, text: options.hint }) : null,
      select,
    ]);
  }

  function checkboxField(options) {
    const box = el('input', { type: 'checkbox', checked: options.checked });
    box.addEventListener('change', () => options.onChange(box.checked));
    return el('div', { class: 'field' }, el('label', { class: 'check' }, [box, el('span', { text: options.label })]));
  }

  /* The box for an "answer name" such as amount_owed. */
  function keyField(owner, property, label, hint) {
    return textField({
      label: label,
      hint: hint + ' Lowercase letters, numbers and underscores only.',
      value: owner[property],
      maxlength: 40,
      onInput: (value) => {
        owner[property] = value.trim();
        changed();
      },
    });
  }

  /* A "go to" menu listing every other step.
       owner[property] holds the id of the step to go to.
       currentStep is left out of the list (a step cannot lead to itself). */
  function targetField(label, owner, property, currentStep) {
    const NEW = '__new__';
    const choices = [{ value: '', label: 'Choose a step…' }];
    flow()
      .steps.filter((step) => step.id !== currentStep.id)
      .forEach((step) => choices.push({ value: step.id, label: stepName(step) }));
    if (owner[property] && !engine.findStep(flow(), owner[property])) {
      choices.push({ value: owner[property], label: '(a step that no longer exists)' });
    }
    choices.push({ value: NEW, label: '+ Create a new step…' });

    return selectField({
      label: label,
      value: owner[property],
      options: choices,
      onChange: (value, menu) => {
        if (value !== NEW) {
          owner[property] = value;
          changed();
          recordNow();
          renderCanvas(); // redraw the arrow straight away
          return;
        }
        /* Create a step and point this path at it, staying on this form.
           (On the canvas the new box appears beside this one.) */
        chooseStepType(
          (step) => {
            owner[property] = step.id;
            toast(canvasShown() ? 'New step added. Select its box on the canvas to fill it in.' : 'New step added to the list of steps. Open it there to fill it in.');
            select(currentStep.id, true);
          },
          () => (menu.value = owner[property] || '') // cancelled: put the menu back
        );
      },
    });
  }

  /* A list of things that can be added, removed and re-ordered
     (options, rules, document details, links).
       options.items   the list itself (changed directly)
       options.row     function(item) -> the form fields for one item      */
  function listEditor(options) {
    const box = el('div', { class: 'list-editor' });
    box.appendChild(el('h3', { class: 'list-title', text: options.title }));
    if (options.hint) box.appendChild(el('p', { class: 'field-hint', text: options.hint }));

    const redraw = (focusLastRow) => {
      changed();
      runChecks();
      recordNow();
      renderMain();
      renderCanvas();
      if (focusLastRow) {
        /* Find this same list again in the redrawn form (by its title). */
        const same = Array.from(main.querySelectorAll('.list-editor')).find((item) => item.querySelector('.list-title').textContent === options.title);
        const rows = (same || main).querySelectorAll('.list-row');
        const last = rows[rows.length - 1];
        const input = last && last.querySelector('input, select, textarea');
        if (input) input.focus();
      }
    };

    options.items.forEach((item, index) => {
      const move = (direction) => {
        options.items.splice(index, 1);
        options.items.splice(index + direction, 0, item);
        redraw();
      };
      box.appendChild(
        el('div', { class: 'list-row' }, [
          el('div', { class: 'list-row-head' }, [
            el('span', { class: 'list-row-name', text: options.itemName + ' ' + (index + 1) }),
            el('span', { class: 'list-row-actions' }, [
              el('button', { type: 'button', class: 'btn btn-quiet btn-small', disabled: index === 0, onclick: () => move(-1), 'aria-label': 'Move ' + options.itemName + ' ' + (index + 1) + ' up' }, 'Up'),
              el(
                'button',
                { type: 'button', class: 'btn btn-quiet btn-small', disabled: index === options.items.length - 1, onclick: () => move(1), 'aria-label': 'Move ' + options.itemName + ' ' + (index + 1) + ' down' },
                'Down'
              ),
              el(
                'button',
                {
                  type: 'button',
                  class: 'btn btn-quiet btn-small btn-quiet-danger',
                  'aria-label': 'Remove ' + options.itemName + ' ' + (index + 1),
                  onclick: () => {
                    options.items.splice(index, 1);
                    redraw();
                  },
                },
                'Remove'
              ),
            ]),
          ]),
          el('div', { class: 'list-row-fields' }, options.row(item)),
        ])
      );
    });

    box.appendChild(
      el(
        'button',
        {
          type: 'button',
          class: 'btn btn-secondary btn-small',
          onclick: () => {
            options.items.push(options.create());
            redraw(true);
          },
        },
        options.addLabel
      )
    );
    return box;
  }

  /* Buttons that drop {{answer_name}} into a text box at the cursor.
     Only answers from OTHER steps are offered for a step's own text
     (pass null for exceptStep to offer everything). */
  function answerChips(textarea, exceptStep) {
    const answers = engine.answerDefinitions(flow()).filter((answer) => !exceptStep || answer.stepId !== exceptStep.id);
    const chips = answers.map((answer) => ({ key: answer.key, title: answer.label })).concat([{ key: 'today', title: "Today's date" }]);

    return el('div', { class: 'chips' }, [
      el('span', { class: 'chips-label', text: 'Insert an answer:' }),
      chips.map((chip) =>
        el(
          'button',
          {
            type: 'button',
            class: 'chip',
            title: chip.title,
            onclick: () => {
              const token = '{{' + chip.key + '}}';
              const start = textarea.selectionStart;
              textarea.setRangeText(token, start, textarea.selectionEnd, 'end');
              textarea.focus();
              textarea.dispatchEvent(new Event('input')); // so the change is recorded
            },
          },
          chip.key
        )
      ),
    ]);
  }
})();
