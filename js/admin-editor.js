/* ==========================================================================
   admin-editor.js  –  runs on admin/editor.html: create or edit ONE guide

   The page address decides which guide:
     editor.html           a brand-new guide
     editor.html?id=…      an existing guide

   How this file is organised:
     1. Loading the guide
     2. The top bar            (save, publish, preview)
     3. The list on the left   (guide details, steps, map, checks)
     4. The forms on the right (one per kind of step)
     5. Small form-building helpers

   The guide being edited lives in the variable "guide". Typing in a form
   changes "guide" straight away; nothing reaches the database until the
   admin presses Save draft or Publish.
   ========================================================================== */
(function () {
  'use strict';

  const { el, clear, slugify, debounce, queryParam, formatDateTime } = YLN.util;
  const { confirm, toast } = YLN.admin;
  const adminStore = YLN.adminStore;
  const engine = YLN.engine;

  const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

  let guide = null; // { id, slug, title, summary, definition: { start, steps } }
  let selected = 'details'; // 'details', 'map', 'checks' or the id of a step
  let unsaved = false; // are there changes that have not been saved?
  let autoSlug = false; // keep the web address in step with the title (new guides only)
  let publishedAt = null; // when the guide was last published (null = never)
  let savedAt = null;
  let problems = []; // result of the automatic checks

  const app = document.getElementById('app');
  const main = document.getElementById('editor-main');
  const side = document.getElementById('side-list');
  const nameHeading = document.getElementById('guide-name');
  const statusLine = document.getElementById('save-status');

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

    document.getElementById('save-button').addEventListener('click', () => save());
    document.getElementById('publish-button').addEventListener('click', publish);
    document.getElementById('preview-button').addEventListener('click', openPreview);
    document.getElementById('preview-close').addEventListener('click', () => document.getElementById('preview-dialog').close());

    /* Warn before leaving the page with unsaved work. */
    window.addEventListener('beforeunload', (event) => {
      if (unsaved) event.preventDefault();
    });
    /* Ctrl+S (or Cmd+S on a Mac) saves the draft. */
    document.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        save();
      }
    });

    runChecks();
    renderAll();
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
    renderStatus();
    refreshSoon();
  }

  /* Re-run the checks and redraw the list on the left, shortly after typing stops. */
  const refreshSoon = debounce(() => {
    runChecks();
    renderSide();
  }, 300);

  function runChecks() {
    problems = engine.validateFlow(flow());
  }

  function renderStatus() {
    nameHeading.textContent = guide.title.trim() || 'Untitled guide';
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
      const saved = await adminStore.saveFlow({ id: guide.id || undefined, slug: guide.slug, title: guide.title, summary: guide.summary, definition: flow() });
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

    const ok = await confirm({
      title: 'Publish this guide?',
      message: 'Your changes will be saved, and visitors will see this version straight away.',
      confirmLabel: 'Save and publish',
    });
    if (!ok) return;
    if (!(await save())) return;

    try {
      await adminStore.publishFlow(guide.id);
      await loadPublishedState();
      renderStatus();
      toast('Published. Visitors can now see this version.');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  /* Run the guide in a pop-up, exactly as a visitor would see it. */
  function openPreview() {
    const dialog = document.getElementById('preview-dialog');
    const root = document.getElementById('preview-root');
    clear(root);
    YLN.runner.mount(root, flow(), { title: guide.title || 'Untitled guide', preview: true });
    dialog.showModal();
  }

  /* ======================================================================
     3. THE LIST ON THE LEFT
     ====================================================================== */

  function renderAll() {
    renderStatus();
    renderSide();
    renderMain();
  }

  /* Show a different part of the guide on the right. */
  function select(view, keepFocus) {
    selected = view;
    renderSide();
    renderMain();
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
    side.appendChild(sideButton('map', el('span', { class: 'side-title', text: 'Map' })));
    side.appendChild(
      sideButton('checks', [
        el('span', { class: 'side-title', text: 'Checks' }),
        errorCount ? el('span', { class: 'badge badge-error', text: errorCount + ' to fix' }) : null,
        !errorCount && warningCount ? el('span', { class: 'badge badge-changed', text: warningCount + ' to check' }) : null,
        !problems.length ? el('span', { class: 'badge badge-live', text: 'All good' }) : null,
      ])
    );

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

  /* Pop-up asking which kind of step to add. Calls onCreated(step) afterwards. */
  function chooseStepType(onCreated, onCancel) {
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
                const step = engine.createStep(type);
                /* Put the new step straight after the one being edited. */
                const position = flow().steps.findIndex((item) => item.id === selected);
                if (position >= 0) flow().steps.splice(position + 1, 0, step);
                else flow().steps.push(step);
                if (!flow().start) flow().start = step.id;
                created = true;
                dialog.close();
                changed();
                runChecks();
                onCreated(step);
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
     4. THE FORMS ON THE RIGHT
     ====================================================================== */

  function renderMain() {
    clear(main);
    const step = engine.findStep(flow(), selected);
    if (selected === 'map') renderMap();
    else if (selected === 'checks') renderChecks();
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
      return;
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
          el('button', { type: 'button', class: 'btn btn-quiet btn-small', disabled: index === 0, onclick: () => moveStep(step, -1) }, 'Move up'),
          el('button', { type: 'button', class: 'btn btn-quiet btn-small', disabled: index === steps.length - 1, onclick: () => moveStep(step, 1) }, 'Move down'),
          el('button', { type: 'button', class: 'btn btn-quiet btn-small btn-quiet-danger', onclick: () => deleteStep(step) }, 'Delete step'),
        ]),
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
  }

  function moveStep(step, direction) {
    const steps = flow().steps;
    const index = steps.indexOf(step);
    steps.splice(index, 1);
    steps.splice(index + direction, 0, step);
    changed();
    select(step.id, true);
  }

  async function deleteStep(step) {
    const ok = await confirm({
      title: 'Delete this step?',
      message: '"' + (step.title || 'Untitled step') + '" will be removed. Any paths that lead to it will need a new destination.',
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
    select('details');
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
          renderMain();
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
     5. FORM-BUILDING HELPERS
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
          return;
        }
        /* Create a step and point this path at it, staying on this form. */
        chooseStepType(
          (step) => {
            owner[property] = step.id;
            toast('New step added to the list of steps. Open it there to fill it in.');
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
      renderMain();
      if (focusLastRow) {
        const rows = main.querySelectorAll('.list-row');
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
