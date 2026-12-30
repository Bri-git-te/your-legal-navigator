/* ==========================================================================
   store.js  –  where VISITOR pages get published guides from

   There are two modes, chosen automatically from js/config.js:

     'demo'      config.js is empty. Guides come from data/sample-flows.js
                 (plus any changes made in the admin area of THIS browser).

     'supabase'  config.js has your Supabase details. Guides are read from
                 the database table "published_flows".

   Visitor pages only ever READ published guides. We use the browser's
   built-in fetch() for that, so visitors do not have to download the larger
   Supabase library (only the admin area and the private preview need it –
   see admin-store.js and gate.js).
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

  /* The "pass" shown to the database with every request. Normally this is
     the public publishable key from config.js (an ordinary visitor). While
     the site is private, gate.js swaps in the pass of the person who has
     signed in, by calling useToken(). */
  let pass = key;

  function useToken(token) {
    pass = token || key;
  }

  /* Ask the database's web address (REST API) for rows.
     The database rules (supabase/schema.sql) decide what comes back: only
     PUBLISHED guides, and while the site is private only for people who
     have signed in. */
  function restFetch(path) {
    return fetch(url + '/rest/v1/' + path, {
      headers: { apikey: key, Authorization: 'Bearer ' + pass, Accept: 'application/json' },
    });
  }

  function restGet(path) {
    return restFetch(path).then((response) => {
      if (!response.ok) throw new Error('The guides could not be loaded (error ' + response.status + ').');
      return response.json();
    });
  }

  /* Is the whole site private at the moment?  -> true or false
     (The switch is in the admin area: "Who can see the site".)
     This answer only decides what the PAGE shows. The database applies the
     same switch by itself, so changing the answer here unlocks nothing. */
  function siteIsPrivate() {
    if (mode === 'demo') return Promise.resolve(false);
    return restFetch('site_settings?select=is_private&limit=1').then((response) => {
      /* 404 = the database has no switch yet (supabase/schema.sql from
         before this feature). Such a database is open to visitors. */
      if (response.status === 404) return false;
      if (!response.ok) throw new Error('The site could not be loaded (error ' + response.status + ').');
      /* No row at all should never happen; if it does, stay closed. */
      return response.json().then((rows) => !rows.length || rows[0].is_private !== false);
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
    siteIsPrivate: siteIsPrivate,
    useToken: useToken,
    demo: { read: demoRead, write: demoWrite }, // used by admin-store.js
  };
})();
