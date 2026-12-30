/* ==========================================================================
   admin-ai.js  –  the AI ASSISTANT in the editor (admins only)

   The assistant can do three things. None of them saves or publishes
   anything: a person always decides what to keep.
     Draft    write a full first draft of a guide from the briefing
     Suggest  propose better wording for one step
     Review   list possible problems in the guide, step by step

   It only works from trusted source pages, which it reads itself, and it
   has to quote the passage it relied on. Each quote is then checked by a
   computer against the page:
     "Passage found on the page"      the words really are on that page
     "Passage NOT found on the page"  treat with suspicion
   Finding the words does not prove the step is right. A person still has
   to read the source and tick "I have checked this".

   This file draws the screens. The work is done by the small program in
   supabase/functions/ai-assistant/index.ts, reached through admin-store.js.
   ========================================================================== */
(function () {
  'use strict';

  const YLN = (window.YLN = window.YLN || {});
  const { el, clear, safeUrl, externalLink } = YLN.util;

  /* What has happened since the page was opened (not saved anywhere). */
  const state = {
    busy: '', // '', 'create', 'review' or 'suggest:<step id>'
    error: '',
    pages: null, // the pages read during the last request
    notes: [], // things the assistant could not cover
    review: null, // the last review
    suggestions: {}, // step id -> the suggestion waiting for a decision
  };

  const MATCH_LABELS = {
    found: { text: 'Passage found on the page', kind: 'live' },
    'not-found': { text: 'Passage NOT found on the page', kind: 'error' },
    'not-read': { text: 'Page was not read', kind: 'error' },
  };

  /* The label saying whether an AI source's passage was found on its page. */
  function matchBadge(source) {
    if (!source || source.added !== 'ai') return null;
    const label = MATCH_LABELS[source.match] || MATCH_LABELS['not-read'];
    return el('span', { class: 'badge badge-' + label.kind, text: label.text });
  }

  function sourceLine(source) {
    const url = safeUrl(source.url);
    return el('div', { class: 'ai-source' }, [
      el('p', { class: 'ai-source-head' }, [url ? externalLink(url, source.title || url) : el('span', { text: source.title || 'No page' }), ' ', matchBadge(source)]),
      source.quote ? el('blockquote', { class: 'ai-quote', text: source.quote }) : null,
    ]);
  }

  /* Send one request to the assistant and keep the result in "state". */
  async function ask(context, busyName, request) {
    if (state.busy) return null;
    state.busy = busyName;
    state.error = '';
    context.refresh();
    let result = null;
    try {
      const guide = context.guide();
      result = await YLN.adminStore.askAssistant(
        Object.assign({ title: guide.title, briefing: guide.definition.briefing, definition: YLN.engine.cleanFlow(guide.definition) }, request)
      );
      state.pages = result.pages || [];
      state.notes = result.notes || [];
    } catch (error) {
      state.error = error.message;
    }
    state.busy = '';
    context.refresh();
    return result;
  }

  /* ---- the panel ---- */

  /* context = {
       guide(),                  -> the guide being edited { title, summary, definition }
       ui: { textField, selectField, listEditor },   the editor's form builders
       changed(),                tell the editor something was edited
       refresh(),                redraw the panel that is open
       applyDraft(guide),        put an AI draft on the canvas
       applySuggestion(step, suggestion),
       openStep(id), hasStep(id), stepName(id)
     } */
  function renderPanel(container, context) {
    const engine = YLN.engine;
    const guide = context.guide();
    const briefing = guide.definition.briefing;
    const ui = context.ui;

    container.appendChild(el('h2', { class: 'editor-heading', tabindex: '-1', text: 'AI assistant' }));
    container.appendChild(
      el('div', { class: 'notice ai-notice' }, [
        el('p', {}, [
          el('strong', { text: 'A drafting aid, not a lawyer. ' }),
          'It writes and checks drafts using only the official pages listed here. It can be wrong, and it cannot confirm that a guide is legally correct. Read every step against its sources before you publish. Nothing is published automatically.',
        ]),
      ])
    );

    if (YLN.adminStore.demo) {
      container.appendChild(
        el('p', { class: 'notice', text: 'The assistant is not available in demo mode. It needs the database connection and a free AI key: see "Set up the AI assistant" in the README. You can still fill in the briefing below.' })
      );
    }

    /* The briefing: saved with the guide, never shown to visitors. */
    container.appendChild(el('h3', { class: 'checks-title', text: 'Briefing' }));
    container.appendChild(el('p', { class: 'field-hint', text: 'What the assistant is told about this guide. It is saved with the guide and is never shown to visitors.' }));
    container.appendChild(
      ui.textField({
        label: 'Topic',
        hint: 'What the guide helps people do, for example: Making a small claim for money you are owed',
        value: briefing.topic,
        maxlength: 300,
        onInput: (value) => {
          briefing.topic = value;
          context.changed();
        },
      })
    );
    container.appendChild(
      ui.selectField({
        label: 'Part of the UK',
        hint: 'The law is different in each. The assistant writes only for the part you choose.',
        value: briefing.jurisdiction,
        options: engine.JURISDICTIONS.map((name) => ({ value: name, label: name })),
        onChange: (value) => {
          briefing.jurisdiction = value;
          context.changed();
        },
      })
    );
    container.appendChild(
      ui.textField({
        label: 'Who it is for (optional)',
        hint: 'For example: People without a lawyer who are owed less than £10,000',
        value: briefing.audience,
        maxlength: 300,
        onInput: (value) => {
          briefing.audience = value;
          context.changed();
        },
      })
    );
    container.appendChild(
      ui.textField({
        label: 'Notes for the assistant (optional)',
        hint: 'Anything to include, leave out or take care over.',
        value: briefing.notes,
        maxlength: 2000,
        multiline: true,
        rows: 3,
        onInput: (value) => {
          briefing.notes = value;
          context.changed();
        },
      })
    );
    container.appendChild(
      ui.listEditor({
        title: 'Trusted pages to work from',
        hint:
          'Official pages only, such as GOV.UK, legislation.gov.uk, judiciary.uk, mygov.scot, nidirect.gov.uk or Citizens Advice. Up to 8. ' +
          (briefing.jurisdiction === 'Scotland' || briefing.jurisdiction === 'Northern Ireland'
            ? 'For ' + briefing.jurisdiction + ' you need to add the pages yourself.'
            : 'If you add fewer than three, the assistant also looks for pages about the topic on GOV.UK.'),
        items: briefing.sources,
        addLabel: '+ Add a page',
        itemName: 'Page',
        create: () => ({ title: '', url: '' }),
        row: (source) => [
          ui.textField({
            label: 'Web address',
            hint: 'Must start with https://',
            value: source.url,
            maxlength: 1000,
            inputType: 'url',
            onInput: (value) => {
              source.url = value.trim();
              context.changed();
            },
          }),
        ],
      })
    );

    /* The two things the assistant can do with a whole guide. */
    const off = !!state.busy || YLN.adminStore.demo;
    container.appendChild(el('h3', { class: 'checks-title', text: 'Ask the assistant' }));
    container.appendChild(
      el('div', { class: 'ai-actions' }, [
        el('button', { type: 'button', class: 'btn btn-primary', id: 'ai-draft-button', disabled: off, onclick: () => draft(context) }, state.busy === 'create' ? 'Drafting…' : 'Draft a full guide'),
        el('button', { type: 'button', class: 'btn btn-secondary', id: 'ai-review-button', disabled: off, onclick: () => review(context) }, state.busy === 'review' ? 'Reviewing…' : 'Review this guide'),
      ])
    );
    container.appendChild(
      el('p', {
        class: 'field-hint',
        text: 'To improve the wording of a single step, open the step and use "Suggest wording". What is sent: this guide and its briefing, never anything a visitor has typed. On Google\'s free plan, Google may use what is sent to improve its products.',
      })
    );

    const status = el('div', { class: 'ai-status', role: 'status' });
    container.appendChild(status);
    if (state.busy) status.appendChild(el('p', { class: 'notice', text: 'The assistant is reading the source pages and working. This can take up to a minute or two. You can carry on editing.' }));
    if (state.error) status.appendChild(el('p', { class: 'notice notice-error', text: state.error }));

    if (state.pages) container.appendChild(pagesBox());
    if (state.notes.length) {
      container.appendChild(el('h3', { class: 'checks-title', text: 'Not covered by the sources (' + state.notes.length + ')' }));
      container.appendChild(el('p', { class: 'field-hint', text: 'Points the assistant could not back up from the pages it read. Check these yourself.' }));
      container.appendChild(el('ul', { class: 'ai-notes' }, state.notes.map((note) => el('li', { text: note }))));
    }
    if (state.review) container.appendChild(reviewBox(context));
  }

  /* Which pages the assistant read last time. */
  function pagesBox() {
    const box = el('div', { class: 'ai-pages' });
    box.appendChild(el('h3', { class: 'checks-title', text: 'Pages the assistant read (' + state.pages.filter((page) => page.status === 'read').length + ' of ' + state.pages.length + ')' }));
    box.appendChild(
      el(
        'ul',
        { class: 'ai-page-list' },
        state.pages.map((page) => {
          const url = safeUrl(page.url);
          return el('li', {}, [
            el('span', { class: 'badge badge-' + (page.status === 'read' ? 'live' : 'error'), text: page.status === 'read' ? 'Read' : 'Not read' }),
            ' ',
            url ? externalLink(url, page.title || page.url) : el('span', { text: page.url || 'No address' }),
            page.found === 'search' ? el('span', { class: 'field-hint', text: ' (found on GOV.UK by the assistant)' }) : null,
            page.reason ? el('span', { class: 'field-hint', text: ' ' + page.reason }) : null,
          ]);
        })
      )
    );
    return box;
  }

  const SEVERITY = {
    high: { text: 'Serious', kind: 'error' },
    medium: { text: 'Worth fixing', kind: 'changed' },
    low: { text: 'Minor', kind: 'draft' },
  };

  function reviewBox(context) {
    const review = state.review;
    const box = el('div', { class: 'ai-review' });
    box.appendChild(el('h3', { class: 'checks-title', text: 'Review (' + review.issues.length + (review.issues.length === 1 ? ' point)' : ' points)') }));
    if (review.summary) box.appendChild(el('p', { text: review.summary }));
    if (!review.issues.length) {
      box.appendChild(el('p', { class: 'notice', text: 'The assistant did not find anything to raise. That is not a guarantee: it only compared the guide with the pages it read.' }));
      return box;
    }
    box.appendChild(
      el(
        'ul',
        { class: 'ai-issues' },
        review.issues.map((issue) => {
          const severity = SEVERITY[issue.severity] || SEVERITY.medium;
          const exists = issue.stepId && context.hasStep(issue.stepId);
          return el('li', { class: 'ai-issue' }, [
            el('p', { class: 'ai-issue-head' }, [
              el('span', { class: 'badge badge-' + severity.kind, text: severity.text }),
              ' ',
              exists
                ? el('button', { type: 'button', class: 'link-button', title: 'Open this step', onclick: () => context.openStep(issue.stepId) }, context.stepName(issue.stepId))
                : el('span', { class: 'check-where', text: 'Whole guide' }),
            ]),
            el('p', { text: issue.issue }),
            issue.suggestion ? el('p', {}, [el('strong', { text: 'Suggestion: ' }), issue.suggestion]) : null,
            issue.source ? sourceLine(issue.source) : null,
          ]);
        })
      )
    );
    return box;
  }

  async function draft(context) {
    const guide = context.guide();
    if (!guide.definition.briefing.topic.trim() && !guide.title.trim()) {
      state.error = 'Say what the guide is about first: fill in "Topic".';
      return context.refresh();
    }
    const stepCount = guide.definition.steps.length;
    const ok = await YLN.admin.confirm({
      title: 'Draft a full guide?',
      message:
        'The assistant will write a complete first draft and put it on the canvas' +
        (stepCount ? ', replacing the ' + (stepCount === 1 ? 'step' : stepCount + ' steps') + ' that are there now. Undo brings them back.' : '.') +
        ' Nothing is saved or published until you choose to.',
      confirmLabel: 'Write the draft',
    });
    if (!ok) return;
    const result = await ask(context, 'create', { action: 'create' });
    if (result && result.guide) context.applyDraft(result.guide);
  }

  async function review(context) {
    const result = await ask(context, 'review', { action: 'review' });
    if (result && result.review) {
      state.review = result.review;
      context.refresh();
    }
  }

  /* ---- the helper inside one step ---- */

  function renderStepHelper(container, context, step) {
    if (step.type === 'branch') return; // a branch has no wording to improve
    const box = el('div', { class: 'list-editor ai-step' });
    container.appendChild(box);
    box.appendChild(el('h3', { class: 'list-title', text: 'AI assistant' }));

    if (YLN.adminStore.demo) {
      box.appendChild(el('p', { class: 'field-hint', text: 'Not available in demo mode. See "Set up the AI assistant" in the README.' }));
      return;
    }

    const suggestion = state.suggestions[step.id];
    const busyHere = state.busy === 'suggest:' + step.id;

    if (!suggestion) {
      const field = context.ui.textField({
        label: 'What would you like improved? (optional)',
        hint: 'For example: make this shorter, or explain what a "defendant" is.',
        value: '',
        maxlength: 500,
        onInput: () => {},
      });
      box.appendChild(field);
      box.appendChild(
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-secondary btn-small ai-suggest-button',
            disabled: !!state.busy,
            onclick: async () => {
              const instruction = field.querySelector('input').value;
              const result = await ask(context, 'suggest:' + step.id, { action: 'suggest', stepId: step.id, instruction: instruction });
              if (result && result.suggestion) {
                state.suggestions[step.id] = result.suggestion;
                context.refresh();
              }
            },
          },
          busyHere ? 'Working…' : 'Suggest wording'
        )
      );
      if (busyHere) box.appendChild(el('p', { class: 'field-hint', role: 'status', text: 'Reading the source pages and writing a suggestion. This can take a minute.' }));
      if (state.error && !state.busy) box.appendChild(el('p', { class: 'notice notice-error', text: state.error }));
      return;
    }

    /* A suggestion is waiting: show it next to what is there now. */
    const PARTS = [
      ['title', 'Heading'],
      ['body', 'Text'],
      ['hint', 'Hint'],
      ['template', 'Document text'],
    ];
    const changes = PARTS.filter(([key]) => typeof step[key] === 'string' && suggestion[key] && suggestion[key] !== step[key]);

    if (suggestion.explanation) box.appendChild(el('p', { class: 'ai-explanation', text: suggestion.explanation }));
    if (!changes.length) box.appendChild(el('p', { class: 'notice', text: 'The assistant suggests leaving the wording as it is.' }));
    changes.forEach(([key, label]) => {
      box.appendChild(
        el('div', { class: 'ai-compare' }, [
          el('p', { class: 'ai-compare-label', text: label + ' now' }),
          el('p', { class: 'ai-compare-old', text: step[key] || '(empty)' }),
          el('p', { class: 'ai-compare-label', text: label + ' suggested' }),
          el('p', { class: 'ai-compare-new', text: suggestion[key] }),
        ])
      );
    });
    if (suggestion.sources.length) {
      box.appendChild(el('p', { class: 'ai-compare-label', text: 'Sources the assistant relied on (they are added to this step if you accept)' }));
      suggestion.sources.forEach((source) => box.appendChild(sourceLine(source)));
    } else {
      box.appendChild(el('p', { class: 'notice notice-error', text: 'The assistant gave no source for this suggestion. Check it carefully before accepting.' }));
    }
    box.appendChild(
      el('div', { class: 'ai-actions' }, [
        changes.length || suggestion.sources.length
          ? el(
              'button',
              {
                type: 'button',
                class: 'btn btn-primary btn-small ai-accept-button',
                onclick: () => {
                  delete state.suggestions[step.id];
                  context.applySuggestion(step, suggestion);
                },
              },
              'Accept'
            )
          : null,
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-secondary btn-small ai-dismiss-button',
            onclick: () => {
              delete state.suggestions[step.id];
              context.refresh();
            },
          },
          'Dismiss'
        ),
      ])
    );
  }

  YLN.assistant = { renderPanel: renderPanel, renderStepHelper: renderStepHelper, matchBadge: matchBadge, state: state };
})();
