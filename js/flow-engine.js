/* ==========================================================================
   flow-engine.js  –  the RULES of a guide (no page layout in this file)

   A guide ("flow") is stored as plain data that looks like this:

     {
       start: 'id-of-first-step',
       steps: [
         { id, type: 'info',     title, body, next },
         { id, type: 'question', title, body, hint, answerKey, answerType,
                                  required, options: [{ label, value, next }], next },
         { id, type: 'branch',   title, rules: [{ answerKey, op, value, next }], otherwise },
         { id, type: 'document', title, body, fields: [{ key, label, type, required, hint }],
                                  documentTitle, template, next },
         { id, type: 'outcome',  title, body, links: [{ label, url }] }
       ]
     }

   Every step may also have  pos: { x, y }  – where its box sits on the
   admin's canvas. Visitors never see or use it.

   ADMIN-ONLY PARTS (removed from the copy that visitors receive):
     step.sources   where the information in the step comes from:
                    [{ title, url, quote, checked, added, match }]
                      quote    the passage relied on
                      checked  a person has ticked "I have checked this"
                      added    'ai' if the AI assistant added it
                      match    for AI sources: was the passage found on the
                               page?  'found' | 'not-found' | 'not-read'
     step.noSource  true = "this step does not need a source"
     flow.briefing  what the AI assistant is told about this guide:
                    { topic, jurisdiction, audience, notes, sources: [{ title, url }] }

   This file knows how to:
     - tidy up a guide that came from the database or a file   (cleanFlow)
     - work out which step comes next                          (nextStepId, resolveStep)
     - fill {{placeholders}} with the visitor's answers        (fillTemplate)
     - check a guide for mistakes before it is published       (validateFlow)
     - remove the admin-only parts                             (publicFlow)
     - count sources, and list what changed between versions   (sourceSummary, diffFlows)

   The visitor pages AND the admin editor both use it, so the rules are
   written only once.
   ========================================================================== */
(function () {
  'use strict';

  const YLN = (window.YLN = window.YLN || {});

  /* The kinds of step an admin can add. */
  const STEP_TYPES = {
    info: { label: 'Information', help: 'Shows some text, then a Continue button.' },
    question: { label: 'Question', help: 'Asks the visitor something. Choice questions can send each answer down a different path.' },
    branch: { label: 'Branch', help: 'Invisible to visitors. Picks the next step using earlier answers (for example: amount is more than 10000).' },
    document: { label: 'Document', help: 'Collects a few details and builds a letter or document the visitor can print or download.' },
    outcome: { label: 'Outcome', help: 'An end point: explains the result and links to official help.' },
  };

  /* The kinds of answer a question can collect. */
  const ANSWER_TYPES = {
    choice: 'Choose one option',
    text: 'Short text',
    longtext: 'Long text',
    number: 'Number',
    money: 'Amount of money (£)',
    date: 'Date',
  };

  /* Comparisons a Branch step can make. */
  const OPERATORS = {
    is: 'is',
    is_not: 'is not',
    more_than: 'is more than',
    less_than: 'is less than',
    at_least: 'is at least',
    at_most: 'is at most',
  };

  /* Which part of the UK a guide is about. The law differs between them. */
  const JURISDICTIONS = ['England and Wales', 'Scotland', 'Northern Ireland', 'The whole UK'];

  const KEY_PATTERN = /^[a-z][a-z0-9_]*$/; // e.g. amount_owed
  const PLACEHOLDER_PATTERN = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g; // e.g. {{amount_owed}}
  const BUILT_IN_KEYS = ['today']; // {{today}} is always available

  /* ---------- small helpers ---------- */

  /* Force a value to be text and limit its length (protects against
     broken or oversized data). */
  function text(value, maxLength) {
    if (value === null || value === undefined) return '';
    return String(value).slice(0, maxLength || 500);
  }

  function randomId() {
    return 's' + Math.random().toString(36).slice(2, 8);
  }

  /* "How much are you owed?" -> "how_much_are_you_owed" */
  function keyFromText(value) {
    const key = String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 30)
      .replace(/_+$/, '');
    return /^[a-z]/.test(key) ? key : key ? 'q_' + key : '';
  }

  function findStep(flow, id) {
    return (flow.steps || []).find((step) => step.id === id) || null;
  }

  /* ---------- tidy up a guide ---------- */

  /* Returns a clean copy of a guide. Unknown properties are dropped and every
     value is forced to the expected type, so the rest of the code can trust it. */
  function cleanFlow(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const usedIds = new Set();
    const steps = (Array.isArray(source.steps) ? source.steps : [])
      .slice(0, 300)
      .map((step) => cleanStep(step))
      .filter((step) => {
        if (!step || usedIds.has(step.id)) return false;
        usedIds.add(step.id);
        return true;
      });
    return { start: text(source.start, 60), steps: steps, briefing: cleanBriefing(source.briefing) };
  }

  /* What the AI assistant is told about a guide (admin only). */
  function cleanBriefing(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    return {
      topic: text(source.topic, 300),
      jurisdiction: JURISDICTIONS.includes(source.jurisdiction) ? source.jurisdiction : JURISDICTIONS[0],
      audience: text(source.audience, 300),
      notes: text(source.notes, 2000),
      sources: (Array.isArray(source.sources) ? source.sources : []).slice(0, 8).map((item) => ({
        title: text(item && item.title, 300),
        url: text(item && item.url, 1000),
      })),
    };
  }

  /* Where the information in a step comes from (admin only). */
  function cleanSources(raw) {
    return (Array.isArray(raw) ? raw : []).slice(0, 12).map((item) => {
      const source = {
        title: text(item && item.title, 300),
        url: text(item && item.url, 1000),
        quote: text(item && item.quote, 2000),
        checked: !!(item && item.checked === true),
      };
      if (item && item.added === 'ai') {
        source.added = 'ai';
        source.match = ['found', 'not-found', 'not-read'].includes(item.match) ? item.match : 'not-read';
      }
      return source;
    });
  }

  function cleanStep(raw) {
    if (!raw || typeof raw !== 'object' || !STEP_TYPES[raw.type]) return null;
    const step = {
      id: text(raw.id, 60) || randomId(),
      type: raw.type,
      title: text(raw.title, 300),
    };

    /* Where the box sits on the admin's canvas (optional). */
    if (raw.pos && isFinite(Number(raw.pos.x)) && isFinite(Number(raw.pos.y))) {
      const tidy = (value) => Math.max(-50000, Math.min(50000, Math.round(Number(value))));
      step.pos = { x: tidy(raw.pos.x), y: tidy(raw.pos.y) };
    }

    if (raw.type !== 'branch') step.body = text(raw.body, 10000);

    /* Admin only: the sources behind this step. */
    step.sources = cleanSources(raw.sources);
    if (raw.noSource === true) step.noSource = true;

    if (raw.type === 'info' || raw.type === 'document') step.next = text(raw.next, 60);

    if (raw.type === 'question') {
      step.hint = text(raw.hint, 500);
      step.answerKey = text(raw.answerKey, 40);
      step.answerType = ANSWER_TYPES[raw.answerType] ? raw.answerType : 'choice';
      step.required = raw.required !== false;
      step.next = text(raw.next, 60);
      step.options = (Array.isArray(raw.options) ? raw.options : []).slice(0, 30).map((option) => ({
        label: text(option && option.label, 300),
        value: text(option && option.value, 60) || randomId(),
        next: text(option && option.next, 60),
      }));
    }

    if (raw.type === 'branch') {
      step.otherwise = text(raw.otherwise, 60);
      step.rules = (Array.isArray(raw.rules) ? raw.rules : []).slice(0, 30).map((rule) => ({
        answerKey: text(rule && rule.answerKey, 40),
        op: OPERATORS[rule && rule.op] ? rule.op : 'is',
        value: text(rule && rule.value, 300),
        next: text(rule && rule.next, 60),
      }));
    }

    if (raw.type === 'document') {
      step.documentTitle = text(raw.documentTitle, 300);
      step.template = text(raw.template, 20000);
      step.fields = (Array.isArray(raw.fields) ? raw.fields : []).slice(0, 40).map((field) => ({
        key: text(field && field.key, 40),
        label: text(field && field.label, 300),
        type: field && ANSWER_TYPES[field.type] && field.type !== 'choice' ? field.type : 'text',
        required: !(field && field.required === false),
        hint: text(field && field.hint, 500),
      }));
    }

    if (raw.type === 'outcome') {
      step.links = (Array.isArray(raw.links) ? raw.links : []).slice(0, 20).map((link) => ({
        label: text(link && link.label, 300),
        url: text(link && link.url, 1000),
      }));
    }

    return step;
  }

  /* ---------- answers ---------- */

  /* Answers are stored as  answers[key] = { value, label }.
       value = what rules compare against   (e.g. "1250.5" or "2026-12-30")
       label = what people read             (e.g. "£1,250.50" or "30 December 2026") */
  function makeAnswer(type, rawValue, options) {
    const value = String(rawValue === null || rawValue === undefined ? '' : rawValue).trim();
    if (type === 'choice') {
      const option = (options || []).find((item) => item.value === value);
      return { value: value, label: option ? option.label : value };
    }
    if (type === 'money') {
      const amount = parseNumber(value);
      if (isNaN(amount)) return { value: '', label: '' };
      return { value: String(amount), label: '£' + amount.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) };
    }
    if (type === 'number') {
      const number = parseNumber(value);
      return isNaN(number) ? { value: '', label: '' } : { value: String(number), label: String(number) };
    }
    if (type === 'date') {
      return { value: value, label: value ? YLN.util.formatDate(value) : '' };
    }
    return { value: value, label: value };
  }

  /* "£1,250.50" -> 1250.5   (NaN if it is not a number) */
  function parseNumber(value) {
    const cleaned = String(value).replace(/[£,\s]/g, '');
    return cleaned === '' || !/^-?\d*\.?\d+$/.test(cleaned) ? NaN : parseFloat(cleaned);
  }

  /* Replace {{placeholders}} with the visitor's answers.
     blank = what to show when there is no answer (a line to write on, by default). */
  function fillTemplate(template, answers, blank) {
    const missing = blank === undefined ? '__________' : blank;
    return String(template || '').replace(PLACEHOLDER_PATTERN, (whole, key) => {
      const answer = (answers || {})[key];
      if (answer && answer.label !== '') return answer.label;
      if (key === 'today') return YLN.util.formatDate(new Date());
      return missing;
    });
  }

  /* List every {{placeholder}} used in a piece of text. */
  function placeholdersIn(template) {
    const keys = [];
    String(template || '').replace(PLACEHOLDER_PATTERN, (whole, key) => {
      if (!keys.includes(key)) keys.push(key);
      return whole;
    });
    return keys;
  }

  /* ---------- moving through a guide ---------- */

  /* Does one Branch rule match the answers so far? */
  function ruleMatches(rule, answers) {
    const answer = (answers || {})[rule.answerKey];
    const actual = answer ? String(answer.value) : '';
    const expected = String(rule.value || '');

    if (rule.op === 'is' || rule.op === 'is_not') {
      const same = actual.trim().toLowerCase() === expected.trim().toLowerCase();
      return rule.op === 'is' ? same : !same;
    }

    const a = parseNumber(actual);
    const b = parseNumber(expected);
    if (isNaN(a) || isNaN(b)) return false;
    if (rule.op === 'more_than') return a > b;
    if (rule.op === 'less_than') return a < b;
    if (rule.op === 'at_least') return a >= b;
    if (rule.op === 'at_most') return a <= b;
    return false;
  }

  /* Which step id follows this step, given the answers so far? ('' = none) */
  function nextStepId(step, answers) {
    if (!step) return '';
    if (step.type === 'info' || step.type === 'document') return step.next || '';
    if (step.type === 'question') {
      if (step.answerType !== 'choice') return step.next || '';
      const answer = (answers || {})[step.answerKey];
      const option = step.options.find((item) => answer && item.value === answer.value);
      return option ? option.next || '' : '';
    }
    if (step.type === 'branch') {
      const rule = step.rules.find((item) => ruleMatches(item, answers));
      return rule ? rule.next || '' : step.otherwise || '';
    }
    return ''; // an outcome is the end
  }

  /* Find the step to SHOW for a given id. Branch steps are invisible, so we
     keep following them until we land on a step a visitor can see.
     Returns null if the path is broken (the editor's checks prevent this). */
  function resolveStep(flow, id, answers) {
    let step = findStep(flow, id);
    let hops = 0;
    while (step && step.type === 'branch') {
      hops += 1;
      if (hops > 100) return null; // safety net against endless loops
      step = findStep(flow, nextStepId(step, answers));
    }
    return step;
  }

  /* Every place an arrow can START from on a step ("ports").
     Each one is { owner, property, label }: the id of the step it leads to
     is stored in owner[property]. For example a choice question has one
     port per option, and the option itself is the owner.
       info / document        one port   (step.next)
       question (choice)      one per option
       question (other)       one port   (step.next)
       branch                 one per rule, plus "otherwise"
       outcome                none – it is the end                          */
  function ports(step) {
    if (step.type === 'info') return [{ owner: step, property: 'next', label: 'Continue' }];
    if (step.type === 'document') return [{ owner: step, property: 'next', label: 'After the document' }];
    if (step.type === 'question') {
      if (step.answerType === 'choice') return step.options.map((option) => ({ owner: option, property: 'next', label: option.label }));
      return [{ owner: step, property: 'next', label: 'After the answer' }];
    }
    if (step.type === 'branch') {
      return step.rules
        .map((rule) => ({ owner: rule, property: 'next', label: rule.answerKey + ' ' + OPERATORS[rule.op] + ' ' + rule.value }))
        .concat([{ owner: step, property: 'otherwise', label: 'otherwise' }]);
    }
    return [];
  }

  /* Every arrow leaving a step: [{ to, label }]. Used by the map and the checks. */
  function outgoing(step) {
    return ports(step).map((port) => ({
      to: port.owner[port.property],
      /* single-path steps have no label on the simple map */
      label: step.type === 'branch' || (step.type === 'question' && step.answerType === 'choice') ? port.label : '',
    }));
  }

  /* Every answer a guide collects: [{ key, label, type, options, stepId }].
     Used for Branch rule menus and for the placeholder list. */
  function answerDefinitions(flow) {
    const definitions = [];
    const add = (definition) => {
      if (definition.key && !definitions.some((item) => item.key === definition.key)) definitions.push(definition);
    };
    (flow.steps || []).forEach((step) => {
      if (step.type === 'question') {
        add({ key: step.answerKey, label: step.title, type: step.answerType, options: step.options, stepId: step.id });
      }
      if (step.type === 'document') {
        step.fields.forEach((field) => add({ key: field.key, label: field.label, type: field.type, options: [], stepId: step.id }));
      }
    });
    return definitions;
  }

  /* ---------- checking a guide for mistakes ---------- */

  /* Returns a list of problems: [{ level: 'error' | 'warning', stepId, message }].
     Errors must be fixed before publishing. Warnings are worth a look. */
  function validateFlow(flow) {
    const problems = [];
    const error = (stepId, message) => problems.push({ level: 'error', stepId: stepId, message: message });
    const warning = (stepId, message) => problems.push({ level: 'warning', stepId: stepId, message: message });
    const steps = flow.steps || [];
    const exists = (id) => !!findStep(flow, id);

    if (!steps.length) {
      error('', 'This guide has no steps yet. Add at least one step.');
      return problems;
    }
    if (!exists(flow.start)) error('', 'Choose which step visitors see first.');

    const knownKeys = answerDefinitions(flow).map((definition) => definition.key);
    const questionKeys = {};

    /* Check that a "goes to" choice is filled in and points at a real step. */
    const checkTarget = (step, target, what) => {
      if (!target) error(step.id, what + ' does not say which step comes next.');
      else if (!exists(target)) error(step.id, what + ' points to a step that no longer exists.');
      else if (target === step.id) error(step.id, what + ' points back to this same step.');
    };

    /* Warn about {{placeholders}} that no question fills in. */
    const checkPlaceholders = (step, value, where) => {
      placeholdersIn(value).forEach((key) => {
        if (!knownKeys.includes(key) && !BUILT_IN_KEYS.includes(key)) {
          warning(step.id, where + ' uses {{' + key + '}}, but no question or field has that answer name. It will show as a blank line.');
        }
      });
    };

    const checkKey = (step, key, what) => {
      if (!key) error(step.id, what + ' needs an answer name.');
      else if (!KEY_PATTERN.test(key)) error(step.id, what + ': the answer name "' + key + '" may only use lowercase letters, numbers and underscores, and must start with a letter.');
      else if (BUILT_IN_KEYS.includes(key)) error(step.id, what + ': "' + key + '" is reserved. Please choose a different answer name.');
    };

    steps.forEach((step) => {
      if (!step.title.trim()) error(step.id, 'This step needs a title.');
      if (step.body) checkPlaceholders(step, step.body, 'The text');

      if (step.type === 'info') checkTarget(step, step.next, 'This step');

      if (step.type === 'question') {
        checkKey(step, step.answerKey, 'This question');
        if (step.answerKey) {
          if (questionKeys[step.answerKey]) warning(step.id, 'Another question also uses the answer name "' + step.answerKey + '". The later answer replaces the earlier one.');
          questionKeys[step.answerKey] = true;
        }
        if (step.answerType === 'choice') {
          if (step.options.length === 0) error(step.id, 'Add at least one option for visitors to choose.');
          if (step.options.length === 1) warning(step.id, 'This question has only one option.');
          step.options.forEach((option, index) => {
            const name = option.label.trim() ? 'Option "' + option.label + '"' : 'Option ' + (index + 1);
            if (!option.label.trim()) error(step.id, name + ' needs some text.');
            checkTarget(step, option.next, name);
          });
        } else {
          checkTarget(step, step.next, 'This question');
        }
      }

      if (step.type === 'branch') {
        if (!step.rules.length) warning(step.id, 'This branch has no rules, so everyone takes the "otherwise" path.');
        step.rules.forEach((rule, index) => {
          const name = 'Rule ' + (index + 1);
          if (!rule.answerKey) error(step.id, name + ' needs to say which answer to look at.');
          else if (!knownKeys.includes(rule.answerKey)) error(step.id, name + ' looks at "' + rule.answerKey + '", but no question has that answer name.');
          checkTarget(step, rule.next, name);
        });
        checkTarget(step, step.otherwise, 'The "otherwise" path');
      }

      if (step.type === 'document') {
        if (!step.template.trim()) error(step.id, 'The document text is empty.');
        checkPlaceholders(step, step.template, 'The document');
        step.fields.forEach((field, index) => {
          const name = field.label.trim() ? 'Field "' + field.label + '"' : 'Field ' + (index + 1);
          if (!field.label.trim()) error(step.id, name + ' needs a label.');
          checkKey(step, field.key, name);
        });
        checkTarget(step, step.next, 'This step');
      }

      (step.sources || []).forEach((source, index) => {
        const name = source.title.trim() ? 'Source "' + source.title + '"' : 'Source ' + (index + 1);
        if (/^https:\/\//i.test(source.url.trim())) return;
        if (source.match === 'not-read') {
          /* The AI assistant pointed at a page that it was never given. */
          error(step.id, 'The AI assistant relied on a page it did not read. Open this step and remove that source, or replace it with a real one.');
        } else {
          error(step.id, name + ' needs a web address starting with https://');
        }
      });

      if (step.type === 'outcome') {
        step.links.forEach((link, index) => {
          const name = link.label.trim() ? 'Link "' + link.label + '"' : 'Link ' + (index + 1);
          if (!link.label.trim()) error(step.id, name + ' needs some text.');
          if (!YLN.util.safeUrl(link.url)) error(step.id, name + ' needs a web address starting with https://');
        });
      }
    });

    /* Which steps can a visitor actually reach from the first step? */
    const reachable = new Set();
    const queue = exists(flow.start) ? [flow.start] : [];
    while (queue.length) {
      const id = queue.shift();
      if (reachable.has(id)) continue;
      reachable.add(id);
      outgoing(findStep(flow, id)).forEach((edge) => {
        if (edge.to && exists(edge.to)) queue.push(edge.to);
      });
    }
    if (exists(flow.start)) {
      steps.forEach((step) => {
        if (!reachable.has(step.id)) warning(step.id, 'No path leads to this step, so visitors will never see it.');
      });
      if (!steps.some((step) => step.type === 'outcome' && reachable.has(step.id))) {
        warning('', 'No path reaches an Outcome step. Every guide should end with one.');
      }
    }

    /* Branch steps that only lead to each other would loop forever. */
    steps
      .filter((step) => step.type === 'branch')
      .forEach((branch) => {
        const seen = new Set();
        const stack = [branch.id];
        while (stack.length) {
          const current = findStep(flow, stack.pop());
          if (!current || current.type !== 'branch') continue;
          outgoing(current).forEach((edge) => {
            if (edge.to === branch.id && !seen.has('loop')) {
              seen.add('loop');
              error(branch.id, 'This branch can lead back to itself through other branches, which would loop forever.');
            } else if (!seen.has(edge.to)) {
              seen.add(edge.to);
              stack.push(edge.to);
            }
          });
        }
      });

    return problems;
  }

  /* ---------- creating new things (used by the admin editor) ---------- */

  function createStep(type) {
    const step = cleanStep({ id: randomId(), type: type, title: '' });
    if (type === 'question') step.options = [newOption('Yes'), newOption('No')];
    return step;
  }

  function newOption(label) {
    return { label: label || '', value: randomId(), next: '' };
  }

  /* Change a step into a different kind of step, in place.
     Kept: its id (so arrows pointing AT it still work), title, text, position
     and, where the new kind has room for them, the arrows leaving it.
     Lost: settings only the old kind had (options, rules, document text…). */
  function convertStep(step, newType) {
    if (!STEP_TYPES[newType] || step.type === newType) return step;
    const targets = ports(step)
      .map((port) => port.owner[port.property])
      .filter(Boolean);
    const fresh = createStep(newType);
    fresh.id = step.id;
    fresh.title = step.title;
    if (newType !== 'branch') fresh.body = step.body || '';
    if (step.pos) fresh.pos = step.pos;
    fresh.sources = step.sources || [];
    if (step.noSource) fresh.noSource = true;
    ports(fresh).forEach((port, index) => {
      port.owner[port.property] = targets[index] || '';
    });
    /* Empty the old step and refill it, so anything holding on to it stays valid. */
    Object.keys(step).forEach((key) => delete step[key]);
    return Object.assign(step, fresh);
  }

  /* Does this step hold settings that convertStep would throw away? */
  function hasTypeSpecificContent(step) {
    if (step.type === 'question') return !!(step.hint || step.answerKey || step.answerType !== 'choice' || step.options.some((option) => option.label && option.label !== 'Yes' && option.label !== 'No'));
    if (step.type === 'branch') return step.rules.length > 0;
    if (step.type === 'document') return !!(step.template || step.fields.length || step.documentTitle);
    if (step.type === 'outcome') return step.links.length > 0;
    return false;
  }

  /* A brand-new guide with two starter steps, so the editor is never empty. */
  function createFlow() {
    const first = createStep('info');
    const last = createStep('outcome');
    first.title = 'Before you start';
    first.body = 'Explain what this guide covers and who it is for.';
    first.next = last.id;
    last.title = 'What to do next';
    last.body = 'Explain the result and link to official help.';
    return cleanFlow({ start: first.id, steps: [first, last] });
  }

  /* ---------- admin-only parts: sources, briefing, versions ---------- */

  /* The copy of a guide that visitors may receive: no sources, no briefing.
     (The database does the same thing itself when a guide is published –
     see private.public_definition in supabase/schema.sql.) */
  function publicFlow(flow) {
    const clean = cleanFlow(flow);
    delete clean.briefing;
    clean.steps.forEach((step) => {
      delete step.sources;
      delete step.noSource;
    });
    return clean;
  }

  /* How well is a guide backed by sources?
     -> { missing: [steps with no source], unchecked: [{ step, source }],
          unmatched: [{ step, source }], total: number of sources } */
  function sourceSummary(flow) {
    const summary = { missing: [], unchecked: [], unmatched: [], total: 0 };
    (flow.steps || []).forEach((step) => {
      const sources = step.sources || [];
      summary.total += sources.length;
      if (!sources.length && !step.noSource) summary.missing.push(step);
      sources.forEach((source) => {
        if (!source.checked) summary.unchecked.push({ step: step, source: source });
        if (source.added === 'ai' && source.match !== 'found') summary.unmatched.push({ step: step, source: source });
      });
    });
    return summary;
  }

  /* List, in plain words, what is different between two versions of a guide.
     Each version is { title, slug, summary, definition }.
     -> [{ stepId, text }]   (stepId is '' for changes to the guide as a whole) */
  function diffFlows(before, after) {
    const changes = [];
    const add = (stepId, message) => changes.push({ stepId: stepId, text: message });
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const quote = (value) => '"' + (String(value || '').length > 60 ? String(value).slice(0, 59) + '…' : String(value || '')) + '"';
    const name = (step) => STEP_TYPES[step.type].label + ' ' + quote(step.title || 'Untitled step');

    if ((before.title || '') !== (after.title || '')) add('', 'Title changed from ' + quote(before.title) + ' to ' + quote(after.title) + '.');
    if ((before.slug || '') !== (after.slug || '')) add('', 'Web address changed from ' + quote(before.slug) + ' to ' + quote(after.slug) + '.');
    if ((before.summary || '') !== (after.summary || '')) add('', 'Short description changed.');

    const oldFlow = cleanFlow(before.definition);
    const newFlow = cleanFlow(after.definition);
    if (!same(oldFlow.briefing, newFlow.briefing)) add('', 'AI briefing changed.');

    const oldStart = findStep(oldFlow, oldFlow.start);
    const newStart = findStep(newFlow, newFlow.start);
    if (oldFlow.start !== newFlow.start && newStart) add('', 'First step changed' + (oldStart ? ' from ' + quote(oldStart.title) : '') + ' to ' + quote(newStart.title) + '.');

    oldFlow.steps.forEach((step) => {
      if (!findStep(newFlow, step.id)) add('', 'Removed: ' + name(step) + '.');
    });

    /* The words used for each part of a step. */
    const PARTS = {
      type: 'kind of step',
      title: 'heading',
      body: 'text',
      hint: 'hint',
      answerKey: 'answer name',
      answerType: 'kind of answer',
      required: 'whether an answer is required',
      options: 'options',
      rules: 'rules',
      fields: 'details to collect',
      documentTitle: 'document title',
      template: 'document text',
      links: 'useful links',
      sources: 'sources',
      noSource: '"does not need a source" setting',
    };
    let onlyMoved = 0;

    newFlow.steps.forEach((step) => {
      const old = findStep(oldFlow, step.id);
      if (!old) return add(step.id, 'Added: ' + name(step) + '.');

      const parts = Object.keys(PARTS)
        .filter((key) => !same(old[key], step[key]))
        .map((key) => PARTS[key]);
      /* Did any arrow leaving this step change where it points? */
      const targets = (item) => ports(item).map((port) => port.owner[port.property] || '');
      const rewired = !same(targets(old), targets(step));
      /* Options and rules hold their own arrows: do not report those twice. */
      const withoutArrows = (list) => (list || []).map((item) => Object.assign({}, item, { next: '' }));
      const reallyChanged = parts.filter((part) => {
        if (part === 'options') return !same(withoutArrows(old.options), withoutArrows(step.options));
        if (part === 'rules') return !same(withoutArrows(old.rules), withoutArrows(step.rules));
        return true;
      });
      if (rewired) reallyChanged.push('where it leads next');

      if (reallyChanged.length) add(step.id, 'Changed in ' + name(step) + ': ' + reallyChanged.join(', ') + '.');
      else if (!same(old.pos, step.pos)) onlyMoved += 1;
    });

    if (onlyMoved) add('', onlyMoved === 1 ? 'One box was moved on the canvas.' : onlyMoved + ' boxes were moved on the canvas.');
    return changes;
  }

  YLN.engine = {
    STEP_TYPES,
    ANSWER_TYPES,
    OPERATORS,
    KEY_PATTERN,
    BUILT_IN_KEYS,
    JURISDICTIONS,
    cleanFlow,
    publicFlow,
    sourceSummary,
    diffFlows,
    findStep,
    makeAnswer,
    parseNumber,
    fillTemplate,
    placeholdersIn,
    ruleMatches,
    nextStepId,
    resolveStep,
    ports,
    outgoing,
    answerDefinitions,
    validateFlow,
    createStep,
    convertStep,
    hasTypeSpecificContent,
    newOption,
    createFlow,
    keyFromText,
    randomId,
  };
})();
