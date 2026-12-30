/* ==========================================================================
   store.js  –  where VISITOR pages get published guides from

   There are two modes, chosen automatically from js/config.js:

     'demo'      config.js is empty. Guides come from data/sample-flows.js
                 (plus any changes made in the admin area of THIS browser).

     'supabase'  config.js has your Supabase details. Guides are read from
                 the database table "published_flows".

   Visitor pages only ever READ published guides. We use the browser's
   built-in fetch() for that, so visitors do not have to download the larger
   Supabase library (only the admin area needs it – see admin-store.js).
   ========================================================================== */
(function () {
  'use strict';

  const YLN = (window.YLN = window.YLN || {});
  const config = window.YLN_CONFIG || {};
  const url = String(config.supabaseUrl || '').trim().replace(/\/+$/, '');
  const key = String(config.supabaseKey || '').trim();
  const mode = url && key ? 'supabase' : 'demo';

  /* ---------- DEMO MODE: a tiny "database" kept in this browser ---------- */

  const DEMO_KEY = 'yln-demo-db';

  /* The demo database looks like the real one:
       flows     – every guide being worked on (drafts)
       published – copies that visitors can see                       */
  function demoSeed() {
    const now = new Date().toISOString();
    const db = { flows: [], published: [] };
    (window.YLN_SAMPLE_FLOWS || []).forEach((sample, index) => {
      const id = 'sample-' + (index + 1);
      db.flows.push({ id: id, slug: sample.slug, title: sample.title, summary: sample.summary, definition: sample.definition, updated_at: now });
      db.published.push({ flow_id: id, slug: sample.slug, title: sample.title, summary: sample.summary, definition: sample.definition, published_at: now });
    });
    return db;
  }

  function demoRead() {
    try {
      const saved = JSON.parse(localStorage.getItem(DEMO_KEY));
      if (saved && Array.isArray(saved.flows) && Array.isArray(saved.published)) return saved;
    } catch (error) {
      /* storage blocked or damaged: fall back to the sample */
    }
    return demoSeed();
  }

  function demoWrite(db) {
    try {
      localStorage.setItem(DEMO_KEY, JSON.stringify(db));
    } catch (error) {
      throw new Error('Your browser would not save the change. Private browsing mode can cause this.');
    }
  }

  /* ---------- SUPABASE MODE: read from the database ---------- */

  /* Ask the database's web address (REST API) for rows.
     The "apikey" is the public publishable key from config.js. The database
     rules (supabase/schema.sql) only let it read PUBLISHED guides. */
  function restGet(path) {
    return fetch(url + '/rest/v1/' + path, {
      headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' },
    }).then((response) => {
      if (!response.ok) throw new Error('The guides could not be loaded (error ' + response.status + ').');
      return response.json();
    });
  }

  /* ---------- what the visitor pages call ---------- */

  /* All published guides, for the home page: [{ slug, title, summary }] */
  function listPublished() {
    if (mode === 'demo') {
      const list = demoRead().published.map((item) => ({ slug: item.slug, title: item.title, summary: item.summary }));
      return Promise.resolve(list.sort((a, b) => a.title.localeCompare(b.title)));
    }
    return restGet('published_flows?select=slug,title,summary&order=title.asc');
  }

  /* One published guide by its web name, or null if there is none. */
  function getPublished(slug) {
    if (mode === 'demo') {
      return Promise.resolve(demoRead().published.find((item) => item.slug === slug) || null);
    }
    return restGet('published_flows?select=slug,title,summary,definition&slug=eq.' + encodeURIComponent(slug) + '&limit=1').then(
      (rows) => rows[0] || null
    );
  }

  YLN.store = {
    mode: mode,
    supabaseUrl: url,
    supabaseKey: key,
    listPublished: listPublished,
    getPublished: getPublished,
    demo: { read: demoRead, write: demoWrite }, // used by admin-store.js
  };
})();
