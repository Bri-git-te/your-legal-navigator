/* ==========================================================================
   admin-history.js  –  the HISTORY panel of the editor, and the wording
                        used for history entries everywhere in the admin area

   The history itself is written by the database (supabase/schema.sql,
   section 4). This file only SHOWS it:
     - who created, saved, published, unpublished or deleted a guide, and when
     - "What changed" between one version and the one before
     - "Preview" of a version exactly as a visitor would have seen it
     - "Restore" – puts an older version back into the editor. Nothing is
       ever erased: restoring and saving simply adds a new version on top.
   ========================================================================== */
(function () {
  'use strict';

  const YLN = (window.YLN = window.YLN || {});
  const { el, clear, formatDateTime } = YLN.util;

  /* Entries that hold a version of the DRAFT (as opposed to events such as "published"). */
  const DRAFT_ACTIONS = ['baseline', 'created', 'saved'];

  /* "Version 4 saved", "Published (version 4)" … */
  function entryTitle(entry) {
    const version = entry.version ? 'version ' + entry.version : '';
    if (entry.action === 'created') return 'Guide created' + (version ? ' (' + version + ')' : '');
    if (entry.action === 'baseline') return 'Starting point' + (version ? ' (' + version + ')' : '');
    if (entry.action === 'saved') return version ? 'Version ' + entry.version + ' saved' : 'Saved';
    if (entry.action === 'published') return 'Published' + (version ? ' (' + version + ')' : '');
    if (entry.action === 'unpublished') return 'Unpublished';
    if (entry.action === 'deleted') return 'Guide deleted';
    if (entry.action === 'site-private') return 'Site made private';
    if (entry.action === 'site-public') return 'Site made public';
    return entry.action;
  }

  function entryPerson(entry) {
    return entry.actor_email || 'Person not recorded';
  }

  /* The small coloured labels shown on an entry. */
  function entryBadges(entry) {
    const badges = [];
    if (entry.action === 'published') {
      badges.push(
        entry.sources_confirmed
          ? el('span', { class: 'badge badge-live', text: 'Sources confirmed' })
          : el('span', { class: 'badge badge-changed', text: 'Sources not confirmed' })
      );
    }
    if (entry.ai_assisted) badges.push(el('span', { class: 'badge badge-ai', text: 'AI-assisted' }));
    return badges;
  }

  /* Draw the panel.
     context = {
       flowId,                       the guide ('' if it has never been saved)
       current(),                    -> { title, slug, summary, definition } as it is in the editor now
       preview(version),             show a version in the preview pop-up
       restore(version, label),      put a version into the editor
       openStep(stepId),             jump to a step (if it still exists)
       hasStep(stepId)
     } */
  function render(container, context) {
    const adminStore = YLN.adminStore;
    const engine = YLN.engine;
    const copies = new Map(); // history entries already fetched WITH their copy of the guide

    container.appendChild(el('h2', { class: 'editor-heading', tabindex: '-1', text: 'History' }));
    container.appendChild(
      el('p', {
        class: 'field-hint',
        text: adminStore.demo
          ? 'Demo mode: this history is kept only in this browser, to show how it works. With the database connected it is kept permanently and cannot be edited.'
          : 'Every save and every publish is recorded with the person and the time. Entries cannot be edited or deleted.',
      })
    );

    const listBox = el('div', { class: 'history-box', 'aria-live': 'polite' }, el('p', { class: 'field-hint', text: 'Loading…' }));
    container.appendChild(listBox);

    if (!context.flowId) {
      clear(listBox);
      listBox.appendChild(el('p', { class: 'notice', text: 'This guide has not been saved yet. Its history starts with the first save.' }));
      return;
    }

    async function withCopy(entry) {
      if (!copies.has(entry.id)) copies.set(entry.id, await adminStore.getHistoryEntry(entry.id));
      return copies.get(entry.id);
    }

    /* The full draft a history entry stands for. A "published" entry holds
       the public copy (no sources), so use the draft version it came from
       where that is known. */
    async function draftOf(entry) {
      if (entry.action === 'published' && entry.version) {
        const draft = await adminStore.getVersion(entry.flow_id, entry.version);
        if (draft) return draft;
      }
      return withCopy(entry);
    }

    adminStore
      .listHistory(context.flowId)
      .then((entries) => {
        clear(listBox);
        if (!entries.length) {
          listBox.appendChild(el('p', { class: 'notice', text: 'Nothing has been recorded for this guide yet. The history starts with the next save.' }));
          return;
        }
        const list = el('ol', { class: 'history-list' });
        entries.forEach((entry, index) => list.appendChild(row(entry, entries.slice(index + 1))));
        listBox.appendChild(list);
      })
      .catch((error) => {
        clear(listBox);
        listBox.appendChild(el('p', { class: 'notice notice-error', text: 'The history could not be loaded. ' + error.message }));
      });

    /* One entry. "older" = the entries that came before it. */
    function row(entry, older) {
      const details = el('div', { class: 'history-changes', hidden: true });
      const isDraft = DRAFT_ACTIONS.includes(entry.action);
      const hasCopy = entry.action !== 'unpublished';

      /* Run a button's action, showing any error as a message. */
      const attempt = (button, action) => async () => {
        button.disabled = true;
        try {
          await action();
        } catch (error) {
          YLN.admin.toast(error.message, 'error');
        }
        button.disabled = false;
      };

      const changesButton = el('button', { type: 'button', class: 'btn btn-quiet btn-small', 'aria-expanded': 'false' }, 'What changed');
      changesButton.addEventListener(
        'click',
        attempt(changesButton, async () => {
          const open = details.hidden;
          details.hidden = !open;
          changesButton.setAttribute('aria-expanded', open ? 'true' : 'false');
          if (!open || details.childNodes.length) return;
          details.appendChild(el('p', { class: 'field-hint', text: 'Comparing…' }));
          const content = await whatChanged(entry, older);
          clear(details);
          details.appendChild(content);
        })
      );

      const previewButton = el('button', { type: 'button', class: 'btn btn-quiet btn-small' }, 'Preview');
      previewButton.addEventListener(
        'click',
        attempt(previewButton, async () => {
          const copy = await withCopy(entry);
          if (!copy) throw new Error('That entry could not be opened.');
          context.preview(copy, entryTitle(entry) + ' · ' + formatDateTime(entry.happened_at));
        })
      );

      const restoreButton = el('button', { type: 'button', class: 'btn btn-quiet btn-small' }, 'Restore');
      restoreButton.addEventListener(
        'click',
        attempt(restoreButton, async () => {
          const copy = await draftOf(entry);
          if (!copy) throw new Error('That entry could not be opened.');
          const label = (entry.version ? 'version ' + entry.version : 'the version') + ' from ' + formatDateTime(copy.happened_at);
          await context.restore(copy, label);
        })
      );

      return el('li', { class: 'history-item history-' + entry.action }, [
        el('div', { class: 'history-head' }, [el('strong', { class: 'history-title', text: entryTitle(entry) }), entryBadges(entry)]),
        el('p', { class: 'history-meta', text: formatDateTime(entry.happened_at) + ' · ' + entryPerson(entry) }),
        entry.note ? el('p', { class: 'history-note', text: entry.note }) : null,
        hasCopy ? el('div', { class: 'history-actions' }, [isDraft || entry.action === 'published' ? changesButton : null, previewButton, entry.action !== 'deleted' ? restoreButton : null]) : null,
        details,
      ]);
    }

    /* Work out what an entry changed, as a ready-made piece of page. */
    async function whatChanged(entry, older) {
      if (entry.action === 'created') return el('p', { text: 'The guide was created here.' });
      if (entry.action === 'baseline') return el('p', { text: 'This is where the history starts, so there is nothing earlier to compare with.' });

      /* A saved version is compared with the saved version before it;
         a publish is compared with the previous publish (what visitors saw before). */
      const previous =
        entry.action === 'published' ? older.find((item) => item.action === 'published') : older.find((item) => DRAFT_ACTIONS.includes(item.action));
      if (!previous) {
        return el('p', { text: entry.action === 'published' ? 'This was the first time the guide was published.' : 'There is no earlier version to compare with.' });
      }

      const [before, after] = await Promise.all([withCopy(previous), withCopy(entry)]);
      if (!before || !after) throw new Error('Those versions could not be compared.');
      const changes = engine.diffFlows(before, after);

      const intro = entry.action === 'published' ? 'Compared with what visitors saw before (published ' + formatDateTime(previous.happened_at) + '):' : 'Compared with ' + entryTitle(previous).toLowerCase() + ':';
      if (!changes.length) return el('p', { text: intro + ' nothing that visitors or editors would notice.' });

      return el('div', {}, [
        el('p', { class: 'field-hint', text: intro }),
        el(
          'ul',
          { class: 'history-change-list' },
          changes.map((change) =>
            el(
              'li',
              {},
              change.stepId && context.hasStep(change.stepId)
                ? el('button', { type: 'button', class: 'link-button', title: 'Open this step', onclick: () => context.openStep(change.stepId) }, change.text)
                : change.text
            )
          )
        ),
      ]);
    }
  }

  YLN.history = { render: render, entryTitle: entryTitle, entryPerson: entryPerson, entryBadges: entryBadges };
})();
