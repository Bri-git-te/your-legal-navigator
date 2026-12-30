/* ==========================================================================
   flow-runner.js  –  shows a guide to a visitor, ONE STEP AT A TIME

   Used in two places:
     - flow.html            (the real visitor page)
     - admin/editor.html    (the "Preview" window, so admins see exactly
                             what visitors will see)

   How to use it:
     YLN.runner.mount(container, flow, { title, storageKey, preview });

   PRIVACY: answers are kept only in the visitor's own browser, in
   "sessionStorage", which the browser clears when the tab is closed.
   Nothing a visitor types is sent to the database or to anyone else.
   ========================================================================== */
(function () {
  'use strict';

  const YLN = (window.YLN = window.YLN || {});
  const { el, clear, renderRichText, externalLink, safeUrl, downloadFile, slugify } = YLN.util;
  const engine = YLN.engine;

  /* container : the element to draw the guide in
     rawFlow   : the guide data ({ start, steps })
     options   : title      – guide name shown above each step
                 storageKey – where to remember progress (leave out to not remember)
                 preview    – true inside the admin preview                      */
  function mount(container, rawFlow, options) {
    const settings = options || {};
    const flow = engine.cleanFlow(rawFlow);

    /* Everything we remember about this visit:
         history      – ids of the steps seen so far (last one = current step)
         answers      – answers[key] = { value, label, stepId, question }
         showDocument – true while a Document step is showing the finished letter */
    let state = loadProgress() || freshState();
    let isFirstRender = true;

    function freshState() {
      const first = engine.resolveStep(flow, flow.start, {});
      return { history: first ? [first.id] : [], answers: {}, showDocument: false };
    }

    /* ---------- remembering progress (this browser tab only) ---------- */

    function loadProgress() {
      if (!settings.storageKey) return null;
      try {
        const saved = JSON.parse(sessionStorage.getItem(settings.storageKey));
        const valid =
          saved &&
          Array.isArray(saved.history) &&
          saved.history.length > 0 &&
          saved.history.every((id) => engine.findStep(flow, id)) &&
          saved.answers &&
          typeof saved.answers === 'object';
        return valid ? { history: saved.history, answers: saved.answers, showDocument: !!saved.showDocument } : null;
      } catch (error) {
        return null; // storage is blocked or the saved data is damaged: just start again
      }
    }

    function saveProgress() {
      if (!settings.storageKey) return;
      try {
        sessionStorage.setItem(settings.storageKey, JSON.stringify(state));
      } catch (error) {
        /* Private browsing can block storage. The guide still works. */
      }
    }

    /* ---------- moving around ---------- */

    function currentStep() {
      return engine.findStep(flow, state.history[state.history.length - 1]);
    }

    /* Only answers from steps on the visitor's CURRENT path count. If someone
       goes Back and takes a different route, answers from the abandoned route
       are ignored (but kept, so the boxes are still filled in if they return). */
    function activeAnswers() {
      const active = {};
      Object.keys(state.answers).forEach((key) => {
        if (state.history.includes(state.answers[key].stepId)) active[key] = state.answers[key];
      });
      return active;
    }

    function goNext() {
      const step = currentStep();
      const next = engine.resolveStep(flow, engine.nextStepId(step, activeAnswers()), activeAnswers());
      state.showDocument = false;
      state.history.push(next ? next.id : '__broken__');
      render();
    }

    function goBack() {
      const step = currentStep();
      if (state.showDocument && step && step.type === 'document' && step.fields.length) {
        state.showDocument = false; // from the finished letter back to its form
      } else if (state.history.length > 1) {
        state.history.pop();
        state.showDocument = false;
      }
      render();
    }

    function startAgain() {
      state = freshState();
      render();
    }

    /* ---------- drawing the current step ---------- */

    function render() {
      saveProgress();
      clear(container);
      const step = currentStep();

      if (settings.title) container.appendChild(el('p', { class: 'runner-guide-title', text: settings.title }));

      const card = el('div', { class: 'runner-card' });
      container.appendChild(card);

      if (!step) {
        renderBroken(card);
      } else {
        if (step.type !== 'outcome') {
          card.appendChild(el('p', { class: 'runner-step-count', text: 'Step ' + state.history.length }));
        }
        const heading = el('h1', { class: 'runner-title', tabindex: '-1', text: step.title });
        card.appendChild(heading);

        if (step.type === 'info') renderInfo(card, step);
        if (step.type === 'question') renderQuestion(card, step);
        if (step.type === 'document') renderDocument(card, step);
        if (step.type === 'outcome') renderOutcome(card, step);

        /* After a step change, move keyboard and screen-reader focus to the new
           heading so people know the page has changed. */
        if (!isFirstRender) {
          heading.focus({ preventScroll: true });
          if (!settings.preview) container.scrollIntoView({ block: 'start' });
        }
      }

      /* Back / Start again links under the card */
      const footer = el('div', { class: 'runner-footer' });
      const canGoBack = state.history.length > 1 || state.showDocument;
      footer.appendChild(canGoBack ? el('button', { type: 'button', class: 'btn btn-quiet', onclick: goBack }, 'Back') : el('span'));
      if (state.history.length > 1) {
        footer.appendChild(el('button', { type: 'button', class: 'btn btn-quiet', onclick: startAgain }, 'Start again'));
      }
      container.appendChild(footer);

      isFirstRender = false;
    }

    /* The step text, with {{placeholders}} swapped for the visitor's answers. */
    function bodyText(step) {
      if (!step.body) return null;
      const body = renderRichText(engine.fillTemplate(step.body, activeAnswers()));
      body.classList.add('runner-body');
      return body;
    }

    function renderBroken(card) {
      card.appendChild(el('h1', { class: 'runner-title', text: 'Sorry, this guide has a problem' }));
      card.appendChild(el('p', { class: 'runner-body', text: 'We could not work out the next step. Please start again, or try another guide.' }));
      card.appendChild(el('div', { class: 'runner-actions' }, el('button', { type: 'button', class: 'btn btn-primary', onclick: startAgain }, 'Start again')));
    }

    /* ---- Information step ---- */
    function renderInfo(card, step) {
      const body = bodyText(step);
      if (body) card.appendChild(body);
      card.appendChild(el('div', { class: 'runner-actions' }, el('button', { type: 'button', class: 'btn btn-primary', onclick: goNext }, 'Continue')));
    }

    /* ---- Question step ---- */
    function renderQuestion(card, step) {
      const body = bodyText(step);
      if (body) card.appendChild(body);

      const form = el('form', { class: 'runner-form', novalidate: true });
      const saved = state.answers[step.answerKey];
      const field = {
        key: step.answerKey,
        label: step.title,
        type: step.answerType,
        required: step.required,
        hint: step.hint,
        options: step.options,
      };
      /* The heading above already shows the question, so the label is hidden
         visually but still read out by screen readers. */
      const control = buildField(field, saved ? saved.value : '', true);
      form.appendChild(control.node);
      form.appendChild(el('div', { class: 'runner-actions' }, el('button', { type: 'submit', class: 'btn btn-primary' }, 'Continue')));

      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const answer = control.read();
        if (!answer) return; // an error message is now showing
        state.answers[step.answerKey] = { value: answer.value, label: answer.label, stepId: step.id, question: step.title };
        goNext();
      });
      card.appendChild(form);
    }

    /* ---- Document step ---- */
    function renderDocument(card, step) {
      if (step.fields.length && !state.showDocument) {
        renderDocumentForm(card, step);
      } else {
        renderDocumentResult(card, step);
      }
    }

    /* Part 1: ask for the details the document needs. */
    function renderDocumentForm(card, step) {
      const body = bodyText(step);
      if (body) card.appendChild(body);

      const form = el('form', { class: 'runner-form', novalidate: true });
      const controls = step.fields.map((field) => {
        const saved = state.answers[field.key];
        const control = buildField(field, saved ? saved.value : '', false);
        form.appendChild(control.node);
        return { field: field, control: control };
      });
      form.appendChild(el('div', { class: 'runner-actions' }, el('button', { type: 'submit', class: 'btn btn-primary' }, 'Create document')));

      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const answers = controls.map((item) => ({ field: item.field, answer: item.control.read() }));
        const firstProblem = controls.find((item, index) => !answers[index].answer);
        if (firstProblem) {
          firstProblem.control.focus();
          return;
        }
        answers.forEach((item) => {
          state.answers[item.field.key] = { value: item.answer.value, label: item.answer.label, stepId: step.id, question: item.field.label };
        });
        state.showDocument = true;
        render();
      });
      card.appendChild(form);
    }

    /* Part 2: show the finished document with print / download / copy buttons. */
    function renderDocumentResult(card, step) {
      const title = step.documentTitle || step.title;
      const text = engine.fillTemplate(step.template, activeAnswers());

      card.appendChild(
        el('p', { class: 'runner-body', text: 'Check the document carefully. You can go back to change your details, or download it and edit it yourself.' })
      );

      const status = el('p', { class: 'runner-note', role: 'status' });
      const actions = el('div', { class: 'runner-actions' }, [
        el('button', { type: 'button', class: 'btn btn-secondary', onclick: () => printDocument() }, 'Print or save as PDF'),
        el('button', { type: 'button', class: 'btn btn-secondary', onclick: () => downloadWord(title, text) }, 'Download for Word'),
        el('button', { type: 'button', class: 'btn btn-secondary', onclick: () => copyText(text, status) }, 'Copy text'),
      ]);
      card.appendChild(actions);
      card.appendChild(status);

      /* The sheet of paper. Printing shows only this part (see site.css). */
      card.appendChild(el('div', { class: 'paper' }, el('div', { class: 'paper-text', text: text })));

      card.appendChild(
        el('p', { class: 'runner-note', text: 'This document is created in your browser. We do not receive or keep a copy.' })
      );
      card.appendChild(el('div', { class: 'runner-actions' }, el('button', { type: 'button', class: 'btn btn-primary', onclick: goNext }, 'Continue')));
    }

    /* ---- Outcome step ---- */
    function renderOutcome(card, step) {
      const body = bodyText(step);
      if (body) card.appendChild(body);

      const links = step.links.filter((link) => safeUrl(link.url));
      if (links.length) {
        const list = el('ul', { class: 'outcome-links' });
        links.forEach((link) => list.appendChild(el('li', {}, externalLink(safeUrl(link.url), link.label))));
        card.appendChild(list);
      }

      /* "Your answers" summary, closed by default */
      const answers = activeAnswers();
      const keys = Object.keys(answers);
      if (keys.length) {
        const details = el('details', { class: 'answers' }, el('summary', { text: 'Your answers' }));
        const list = el('dl');
        keys.forEach((key) => {
          list.appendChild(el('dt', { text: answers[key].question || key }));
          list.appendChild(el('dd', { text: answers[key].label }));
        });
        details.appendChild(list);
        card.appendChild(details);
      }

      card.appendChild(
        el('div', { class: 'runner-actions' }, [
          el('button', { type: 'button', class: 'btn btn-secondary', onclick: () => printPage(card) }, 'Print this page'),
          settings.preview ? null : el('a', { class: 'btn btn-quiet', href: 'index.html' }, 'See all guides'),
        ])
      );
    }

    render();
  }

  /* ========================================================================
     Building one form field (used by Question steps and Document steps)

     Returns { node, read(), focus() }.
     read() checks the value. If it is fine it returns { value, label };
     if not, it shows an error message under the field and returns null.
     ======================================================================== */
  let fieldCounter = 0;

  function buildField(field, savedValue, hideLabel) {
    fieldCounter += 1;
    const id = 'yln-field-' + fieldCounter;
    const hintId = id + '-hint';
    const errorId = id + '-error';
    const describedBy = (field.hint ? hintId + ' ' : '') + errorId;
    const error = el('p', { class: 'field-error', id: errorId, hidden: true });
    let input; // the main control (the first radio button for choice questions)
    let node;

    if (field.type === 'choice') {
      /* Radio buttons inside a <fieldset>, the accessible way to group them. */
      node = el('fieldset', { class: 'choices field', 'aria-describedby': describedBy });
      node.appendChild(el('legend', { class: hideLabel ? 'sr-only' : 'field-label', text: field.label }));
      if (field.hint) node.appendChild(el('p', { class: 'field-hint', id: hintId, text: field.hint }));
      field.options.forEach((option, index) => {
        const radio = el('input', { type: 'radio', name: id, value: option.value, checked: option.value === savedValue });
        if (index === 0) input = radio;
        node.appendChild(el('label', { class: 'choice' }, [radio, el('span', { text: option.label })]));
      });
      node.appendChild(error);
    } else {
      node = el('div', { class: 'field' });
      node.appendChild(el('label', { for: id, class: hideLabel ? 'sr-only' : null, text: field.label }));
      if (field.hint) node.appendChild(el('p', { class: 'field-hint', id: hintId, text: field.hint }));

      const shared = { id: id, 'aria-describedby': describedBy };
      if (field.type === 'longtext') {
        input = el('textarea', Object.assign({ class: 'textarea', rows: '4', maxlength: '3000' }, shared));
        node.appendChild(input);
      } else if (field.type === 'money') {
        input = el('input', Object.assign({ class: 'input', type: 'text', inputmode: 'decimal', autocomplete: 'off', maxlength: '15' }, shared));
        node.appendChild(el('div', { class: 'input-money' }, [el('span', { 'aria-hidden': 'true', text: '£' }), input]));
      } else if (field.type === 'number') {
        input = el('input', Object.assign({ class: 'input input-short', type: 'text', inputmode: 'decimal', autocomplete: 'off', maxlength: '15' }, shared));
        node.appendChild(input);
      } else if (field.type === 'date') {
        input = el('input', Object.assign({ class: 'input input-short', type: 'date' }, shared));
        node.appendChild(input);
      } else {
        input = el('input', Object.assign({ class: 'input', type: 'text', maxlength: '300' }, shared));
        node.appendChild(input);
      }
      input.value = savedValue || '';
      node.appendChild(error);
    }

    function showError(message) {
      error.textContent = message;
      error.hidden = !message;
      if (field.type !== 'choice') input.setAttribute('aria-invalid', message ? 'true' : 'false');
    }

    function read() {
      let raw;
      if (field.type === 'choice') {
        const chosen = node.querySelector('input:checked');
        raw = chosen ? chosen.value : '';
      } else {
        raw = input.value.trim();
      }

      if (!raw) {
        if (field.required) {
          showError(field.type === 'choice' ? 'Choose an option to continue.' : 'Enter an answer to continue.');
          if (input) input.focus();
          return null;
        }
        showError('');
        return { value: '', label: '' };
      }

      if (field.type === 'money' || field.type === 'number') {
        const number = YLN.engine.parseNumber(raw);
        if (isNaN(number) || number < 0) {
          showError(field.type === 'money' ? 'Enter an amount in pounds, for example 1250 or 1250.50.' : 'Enter a number, for example 3.');
          input.focus();
          return null;
        }
      }
      if (field.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        showError('Enter a full date.');
        input.focus();
        return null;
      }

      showError('');
      return YLN.engine.makeAnswer(field.type, raw, field.options);
    }

    return { node: node, read: read, focus: () => input && input.focus() };
  }

  /* ========================================================================
     Print, download and copy
     ======================================================================== */

  /* Print only the generated document. The class tells site.css to hide
     everything except the sheet of paper while printing. */
  function printDocument() {
    document.body.classList.add('print-document');
    window.addEventListener('afterprint', () => document.body.classList.remove('print-document'), { once: true });
    window.print();
  }

  /* Print the outcome page with the "Your answers" section opened. */
  function printPage(card) {
    const details = card.querySelector('details');
    if (details) details.open = true;
    window.print();
  }

  /* Save the document as a .rtf file. RTF is a simple text format that
     Microsoft Word, Google Docs, LibreOffice and Apple Pages can all open
     and edit, and we can create it without any extra library. */
  function downloadWord(title, text) {
    const paragraphs = text.replace(/\r\n/g, '\n').split('\n').map(rtfEscape).join('\\par\n');
    const rtf = '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0\\froman Times New Roman;}}\\paperw11906\\paperh16838\\margl1440\\margr1440\\margt1440\\margb1440\\f0\\fs24\\sl276\\slmult1\n' + paragraphs + '\n}';
    downloadFile((slugify(title) || 'document') + '.rtf', 'application/rtf', rtf);
  }

  /* Make text safe for an RTF file: escape special characters, and write
     anything outside basic English letters (£, é, curly quotes…) as a code. */
  function rtfEscape(text) {
    let output = '';
    for (const character of text) {
      const code = character.codePointAt(0);
      if (character === '\\' || character === '{' || character === '}') output += '\\' + character;
      else if (character === '\t') output += '\\tab ';
      else if (code < 128) output += character;
      else if (code < 65536) output += '\\u' + (code > 32767 ? code - 65536 : code) + '?';
      else output += '?'; // rare symbols such as emoji are not supported
    }
    return output;
  }

  function copyText(text, status) {
    const done = () => (status.textContent = 'Copied. You can now paste it into an email or document.');
    const failed = () => (status.textContent = 'Could not copy automatically. Select the text below and copy it instead.');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, failed);
    } else {
      failed();
    }
  }

  YLN.runner = { mount: mount };
})();
