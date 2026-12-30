/* ==========================================================================
   admin-list.js  –  runs on admin/index.html: the list of all guides

   From here an admin can: create, edit, publish, unpublish, duplicate,
   export (back up), import and delete guides.

   Each guide shows who created it, who changed it last and who published
   it. The ACTIVITY LOG at the bottom lists everything that has happened to
   every guide (including deleted ones) and can be downloaded as a file.
   The "Who can see the site" box at the top is in admin-visibility.js.
   ========================================================================== */
(function () {
  'use strict';

  const { el, clear, slugify, formatDateTime, downloadFile } = YLN.util;
  const { confirm, toast } = YLN.admin;
  const adminStore = YLN.adminStore;
  const engine = YLN.engine;

  const app = document.getElementById('app');
  const listBox = document.getElementById('guide-rows');
  const importInput = document.getElementById('import-file');
  const activityBox = document.getElementById('activity');
  let guides = []; // the list currently on screen
  let activity = []; // the activity log currently on screen

  YLN.admin.start({ app: app, login: document.getElementById('login'), onReady: init });

  function init() {
    document.getElementById('import-button').addEventListener('click', () => importInput.click());
    importInput.addEventListener('change', importFile);
    document.getElementById('export-all-button').addEventListener('click', exportAll);
    refresh();
    refreshActivity();
    /* The private/public switch. Changing it adds a line to the activity log. */
    YLN.visibility.show(document.getElementById('visibility'), refreshActivity);
  }

  /* ---------- showing the list ---------- */

  async function refresh() {
    try {
      guides = await adminStore.listFlows();
    } catch (error) {
      clear(listBox);
      listBox.appendChild(el('div', { class: 'empty-state' }, [el('h2', { text: 'The guides could not be loaded' }), el('p', { text: error.message })]));
      return;
    }
    clear(listBox);

    if (!guides.length) {
      listBox.appendChild(
        el('div', { class: 'empty-state' }, [
          el('h2', { text: 'No guides yet' }),
          el('p', { text: 'Create your first guide, or add the sample small claims guide to see how one is put together.' }),
          el('div', { class: 'empty-actions' }, [
            el('a', { class: 'btn btn-primary', href: 'editor.html' }, 'Create a guide'),
            el('button', { type: 'button', class: 'btn btn-secondary', onclick: addSample }, 'Add the sample guide'),
          ]),
        ])
      );
      return;
    }

    const list = el('ul', { class: 'admin-list' });
    guides.forEach((guide) => list.appendChild(guideRow(guide)));
    listBox.appendChild(list);
  }

  /* "Created 3 Dec 2026, 10:15 by sam@example.org · Last changed by … · Published by …" */
  function peopleLine(guide) {
    const parts = [];
    if (guide.created_at || guide.created_by) {
      parts.push('Created' + (guide.created_at ? ' ' + formatDateTime(guide.created_at) : '') + (guide.created_by ? ' by ' + guide.created_by : ''));
    } else {
      parts.push('Created before the history was switched on');
    }
    if (guide.updated_by) parts.push('Last changed by ' + guide.updated_by);
    if (guide.published_at) parts.push('Published ' + formatDateTime(guide.published_at) + (guide.published_by ? ' by ' + guide.published_by : ''));
    return parts.join(' · ');
  }

  /* ---------- the activity log ---------- */

  async function refreshActivity() {
    clear(activityBox);
    try {
      activity = await adminStore.listActivity();
    } catch (error) {
      activityBox.appendChild(
        el('p', { class: 'notice', text: 'The activity log could not be loaded. If you have just updated the site, run the new supabase/schema.sql once (see the README). ' + error.message })
      );
      return;
    }
    activityBox.appendChild(
      el('div', { class: 'activity-head' }, [
        el('h2', { text: 'Activity log' }),
        activity.length ? el('button', { type: 'button', class: 'btn btn-secondary btn-small', id: 'activity-download', onclick: downloadActivity }, 'Download as a spreadsheet file') : null,
      ])
    );
    activityBox.appendChild(
      el('p', {
        class: 'field-hint',
        text: adminStore.demo
          ? 'Demo mode: kept only in this browser, to show how it works.'
          : 'Everything that has happened to every guide, including deleted ones. The database writes this by itself and nobody can edit or delete it from the website.',
      })
    );
    if (!activity.length) {
      activityBox.appendChild(el('p', { class: 'notice', text: 'Nothing has been recorded yet.' }));
      return;
    }
    const shown = activity.slice(0, 25);
    activityBox.appendChild(
      el(
        'div',
        { class: 'activity-scroll', tabindex: '0', role: 'region', 'aria-label': 'Activity log' },
        el('table', { class: 'activity-table' }, [
          el('thead', {}, el('tr', {}, ['When', 'Who', 'What', 'Guide'].map((name) => el('th', { scope: 'col', text: name })))),
          el(
            'tbody',
            {},
            shown.map((entry) =>
              el('tr', {}, [
                el('td', { text: formatDateTime(entry.happened_at) }),
                el('td', { text: YLN.history.entryPerson(entry) }),
                el('td', {}, [YLN.history.entryTitle(entry), ' ', YLN.history.entryBadges(entry), entry.note ? el('div', { class: 'field-hint', text: entry.note }) : null]),
                el('td', { text: entry.title || '' }),
              ])
            )
          ),
        ])
      )
    );
    if (activity.length > shown.length) {
      activityBox.appendChild(el('p', { class: 'field-hint', text: 'Showing the latest ' + shown.length + ' of ' + activity.length + '. The download has them all.' }));
    }
  }

  /* A .csv file opens in Excel, Numbers and Google Sheets. */
  function downloadActivity() {
    /* Quote every value. A leading = + - or @ gets an apostrophe in front,
       so a spreadsheet never treats a guide title as a formula. */
    const cell = (value) => {
      let text = String(value === null || value === undefined ? '' : value);
      if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
      return '"' + text.replace(/"/g, '""') + '"';
    };
    const rows = [['When (UTC)', 'Who', 'What', 'Version', 'Guide', 'Web address name', 'Sources confirmed', 'AI-assisted', 'Note', 'Guide id', 'Entry number']];
    activity.forEach((entry) => {
      rows.push([
        entry.happened_at,
        entry.actor_email || '',
        entry.action,
        entry.version || '',
        entry.title || '',
        entry.slug || '',
        entry.action === 'published' ? (entry.sources_confirmed ? 'yes' : 'no') : '',
        entry.ai_assisted ? 'yes' : '',
        entry.note || '',
        entry.flow_id,
        entry.id,
      ]);
    });
    const today = new Date().toISOString().slice(0, 10);
    downloadFile('activity-log-' + today + '.csv', 'text/csv', '\ufeff' + rows.map((row) => row.map(cell).join(',')).join('\r\n'));
  }

  /* Work out the coloured status label for a guide. */
  function statusOf(guide) {
    if (!guide.published_at) return { text: 'Draft', kind: 'draft', help: 'Visitors cannot see this guide.' };
    if (String(guide.updated_at) > String(guide.published_at)) {
      return { text: 'Published, with unpublished changes', kind: 'changed', help: 'Visitors see the older published version.' };
    }
    return { text: 'Published', kind: 'live', help: 'Visitors can see this guide.' };
  }

  function guideRow(guide) {
    const status = statusOf(guide);
    const isLive = !!guide.published_at;
    const editUrl = 'editor.html?id=' + encodeURIComponent(guide.id);

    return el('li', { class: 'admin-row' }, [
      el('div', { class: 'admin-row-main' }, [
        el('h2', {}, el('a', { href: editUrl, text: guide.title })),
        el('p', { class: 'admin-row-meta' }, [
          el('span', { class: 'badge badge-' + status.kind, title: status.help, text: status.text }),
          el('span', { text: 'Last changed ' + formatDateTime(guide.updated_at) }),
        ]),
        el('p', { class: 'admin-row-people', text: peopleLine(guide) }),
        guide.summary ? el('p', { class: 'admin-row-summary', text: guide.summary }) : null,
      ]),
      el('div', { class: 'admin-row-actions' }, [
        el('a', { class: 'btn btn-secondary btn-small', href: editUrl }, 'Edit'),
        isLive
          ? el('a', { class: 'btn btn-quiet btn-small', href: '../flow.html?flow=' + encodeURIComponent(guide.published_slug), target: '_blank', rel: 'opener' }, 'View live') // "opener": the new tab keeps your sign-in
          : null,
        status.kind !== 'live' ? el('button', { type: 'button', class: 'btn btn-quiet btn-small', onclick: () => publish(guide) }, isLive ? 'Publish changes' : 'Publish') : null,
        isLive ? el('button', { type: 'button', class: 'btn btn-quiet btn-small', onclick: () => unpublish(guide) }, 'Unpublish') : null,
        el('button', { type: 'button', class: 'btn btn-quiet btn-small', onclick: () => duplicate(guide) }, 'Duplicate'),
        el('button', { type: 'button', class: 'btn btn-quiet btn-small', onclick: () => exportOne(guide) }, 'Export'),
        el('button', { type: 'button', class: 'btn btn-quiet btn-small btn-quiet-danger', onclick: () => remove(guide) }, 'Delete'),
      ]),
    ]);
  }

  /* Run an action, show any error, then reload the list. */
  async function attempt(action, successMessage) {
    try {
      await action();
      if (successMessage) toast(successMessage);
    } catch (error) {
      toast(error.message, 'error');
    }
    await refresh();
    await refreshActivity();
  }

  /* ---------- actions on one guide ---------- */

  async function publish(guide) {
    let full;
    try {
      full = await adminStore.getFlow(guide.id);
    } catch (error) {
      toast(error.message, 'error');
      return;
    }
    if (!full) return refresh();

    /* Never publish a guide with broken paths. */
    const errors = engine.validateFlow(engine.cleanFlow(full.definition)).filter((problem) => problem.level === 'error');
    if (errors.length) {
      toast('This guide has ' + errors.length + (errors.length === 1 ? ' problem' : ' problems') + ' to fix first. Open it with Edit and look at Checks.', 'error');
      return;
    }

    /* The same sign-off as in the editor: recorded in the history. */
    const ok = await confirm({
      title: 'Publish "' + guide.title + '"?',
      message: 'Visitors will see the latest saved version straight away.',
      confirmLabel: 'Publish',
      content: YLN.admin.sourceNotice(engine.cleanFlow(full.definition)),
      mustTick: YLN.admin.SIGN_OFF,
    });
    if (ok) attempt(() => adminStore.publishFlow(guide.id, { sourcesConfirmed: true }), 'Published. Visitors can now see it.');
  }

  async function unpublish(guide) {
    const ok = await confirm({
      title: 'Unpublish "' + guide.title + '"?',
      message: 'Visitors will no longer be able to open this guide. Your draft is kept, and you can publish it again at any time.',
      confirmLabel: 'Unpublish',
    });
    if (ok) attempt(() => adminStore.unpublishFlow(guide.id), 'Unpublished. The draft is kept.');
  }

  async function remove(guide) {
    const ok = await confirm({
      title: 'Delete "' + guide.title + '"?',
      message: 'This removes the guide and its published version for good. It cannot be undone. Consider using Export first to keep a backup. The deletion itself is recorded in the activity log.',
      confirmLabel: 'Delete for good',
      danger: true,
    });
    if (ok) attempt(() => adminStore.deleteFlow(guide.id), 'Deleted.');
  }

  function duplicate(guide) {
    attempt(async () => {
      const full = await adminStore.getFlow(guide.id);
      if (!full) throw new Error('That guide no longer exists.');
      await adminStore.saveFlow({
        slug: freeSlug(full.slug + '-copy'),
        title: full.title + ' (copy)',
        summary: full.summary,
        definition: full.definition,
      });
    }, 'Copy created as a draft.');
  }

  /* Find a web address that no other guide is using: name, name-2, name-3 … */
  function freeSlug(wanted) {
    const base = slugify(wanted).slice(0, 54) || 'guide';
    const taken = guides.map((guide) => guide.slug);
    let slug = base;
    let number = 2;
    while (taken.includes(slug)) {
      slug = base + '-' + number;
      number += 1;
    }
    return slug;
  }

  /* ---------- export (backup) and import ---------- */

  function backupOf(full) {
    return { title: full.title, slug: full.slug, summary: full.summary, definition: full.definition };
  }

  async function exportOne(guide) {
    try {
      const full = await adminStore.getFlow(guide.id);
      if (!full) return refresh();
      downloadFile(full.slug + '.json', 'application/json', JSON.stringify({ app: 'your-legal-navigator', guides: [backupOf(full)] }, null, 2));
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function exportAll() {
    try {
      const all = [];
      for (const guide of guides) {
        const full = await adminStore.getFlow(guide.id);
        if (full) all.push(backupOf(full));
      }
      if (!all.length) return toast('There are no guides to export yet.', 'error');
      const today = new Date().toISOString().slice(0, 10);
      downloadFile('guides-backup-' + today + '.json', 'application/json', JSON.stringify({ app: 'your-legal-navigator', guides: all }, null, 2));
      toast('Backup downloaded (' + all.length + (all.length === 1 ? ' guide).' : ' guides).'));
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  /* Read a backup file and add its guides as new drafts. Imported guides
     are never published automatically, and never overwrite existing ones. */
  async function importFile() {
    const file = importInput.files[0];
    importInput.value = ''; // so the same file can be chosen again later
    if (!file) return;
    if (file.size > 2000000) return toast('That file is too large to be a guide backup.', 'error');

    let incoming;
    try {
      const parsed = JSON.parse(await file.text());
      incoming = Array.isArray(parsed.guides) ? parsed.guides : [parsed];
    } catch (error) {
      return toast('That file could not be read. Please choose a .json file exported from this admin area.', 'error');
    }

    await attempt(async () => {
      let added = 0;
      for (const item of incoming.slice(0, 50)) {
        /* cleanFlow() throws away anything unexpected in the file. */
        const definition = engine.cleanFlow(item && item.definition);
        if (!definition.steps.length) continue;
        const title = String((item && item.title) || 'Imported guide').slice(0, 200);
        const saved = await adminStore.saveFlow({
          slug: freeSlug(item.slug || title),
          title: title,
          summary: String((item && item.summary) || '').slice(0, 500),
          definition: definition,
        });
        guides.push({ slug: saved.slug }); // so the next one gets a different address
        added += 1;
      }
      if (!added) throw new Error('No guides were found in that file.');
    }, 'Imported as drafts. Check them, then publish.');
  }

  /* Add the sample guide from data/sample-flows.js as a draft. */
  function addSample() {
    attempt(async () => {
      for (const sample of window.YLN_SAMPLE_FLOWS || []) {
        await adminStore.saveFlow({ slug: freeSlug(sample.slug), title: sample.title, summary: sample.summary, definition: sample.definition });
      }
    }, 'Sample guide added as a draft.');
  }
})();
