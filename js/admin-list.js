/* ==========================================================================
   admin-list.js  –  runs on admin/index.html: the list of all guides

   From here an admin can: create, edit, publish, unpublish, duplicate,
   export (back up), import and delete guides.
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
  let guides = []; // the list currently on screen

  YLN.admin.start({ app: app, login: document.getElementById('login'), onReady: init });

  function init() {
    document.getElementById('import-button').addEventListener('click', () => importInput.click());
    importInput.addEventListener('change', importFile);
    document.getElementById('export-all-button').addEventListener('click', exportAll);
    refresh();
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
        guide.summary ? el('p', { class: 'admin-row-summary', text: guide.summary }) : null,
      ]),
      el('div', { class: 'admin-row-actions' }, [
        el('a', { class: 'btn btn-secondary btn-small', href: editUrl }, 'Edit'),
        isLive
          ? el('a', { class: 'btn btn-quiet btn-small', href: '../flow.html?flow=' + encodeURIComponent(guide.published_slug), target: '_blank', rel: 'noopener' }, 'View live')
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

    const ok = await confirm({
      title: 'Publish "' + guide.title + '"?',
      message: 'Visitors will see the latest saved version straight away.',
      confirmLabel: 'Publish',
    });
    if (ok) attempt(() => adminStore.publishFlow(guide.id), 'Published. Visitors can now see it.');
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
      message: 'This removes the guide and its published version for good. It cannot be undone. Consider using Export first to keep a backup.',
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
