/* ==========================================================================
   admin-store.js  –  everything the ADMIN AREA does with data:
                      signing in, and creating / saving / publishing /
                      deleting guides.

   It also reads the HISTORY (who created, saved and published what),
   flips the private/public switch for the whole site, and talks to the
   AI assistant. Signing in itself is in js/auth.js.

   Like store.js, it works in two modes:
     'demo'      no sign-in; changes are saved only in this browser
     'supabase'  real sign-in and a real database

   SECURITY: the checks in this file only decide what the SCREEN shows.
   The real protection is in the database itself (supabase/schema.sql):
   even if someone bypassed these pages, the database refuses to let
   anyone who is not on the admin list read drafts or change anything.
   ========================================================================== */
(function () {
  'use strict';

  const YLN = (window.YLN = window.YLN || {});
  const store = YLN.store;
  const auth = YLN.auth;
  const demo = store.mode === 'demo';

  /* The Supabase connection, signed in as whoever is using this tab. */
  function db() {
    return auth.client();
  }

  /* Turn a database error into a message a person can act on. */
  function friendly(error) {
    const code = error && error.code;
    const message = (error && error.message) || '';
    if (code === '23505') return new Error('Another guide already uses that web address. Please choose a different one.');
    if (code === '23514') return new Error('The database rejected the guide. Check the title and web address, and that the guide is not extremely large.');
    if (code === '42501' || code === 'PGRST301' || /row-level security|permission denied|JWT/i.test(message)) {
      return new Error('You do not have permission to do that. Try signing out and in again.');
    }
    if (/fetch|network/i.test(message)) return new Error('Could not reach the database. Check your internet connection and try again.');
    return new Error(message || 'Something went wrong. Please try again.');
  }

  /* Run a Supabase request and return its data, or throw a friendly error. */
  async function run(request) {
    const { data, error } = await request;
    if (error) throw friendly(error);
    return data;
  }

  function newId() {
    return window.crypto && crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  }

  /* ---------- signing in and out ---------- */

  /* Who is signed in?  -> { email }  or null */
  async function getSession() {
    if (demo) return { email: 'Demo mode' };
    const session = await auth.getSession();
    return session ? { email: session.email } : null;
  }

  async function signIn(email, password) {
    if (demo) return;
    await auth.signIn(email, password);
  }

  async function signOut() {
    if (demo) return;
    await auth.signOut();
  }

  /* Is the signed-in person on the admin list? (They can only see their own
     row in the "admins" table, so a row coming back means "yes".) */
  async function isAdmin() {
    if (demo) return true;
    const session = await auth.getSession();
    if (!session) return false;
    const rows = await run(db().from('admins').select('user_id').eq('user_id', session.id));
    return rows.length > 0;
  }

  /* The signed-in person's access token, for calls that need it. */
  async function accessToken() {
    const session = await auth.getSession();
    if (!session) throw new Error('You are signed out. Please sign in again.');
    return session.token;
  }

  /* ---------- history in demo mode ----------
     In demo mode there is no database, so a small history is kept in this
     browser instead (the newest 60 entries). It shows how the feature works,
     but it is NOT a real audit trail: anyone using this browser can clear it. */

  const DEMO_HISTORY_KEY = 'yln-demo-history';
  const DEMO_USER = 'Demo user (this browser)';

  function demoHistory() {
    try {
      const saved = JSON.parse(localStorage.getItem(DEMO_HISTORY_KEY));
      if (Array.isArray(saved)) return saved;
    } catch (error) {
      /* storage blocked or damaged */
    }
    return [];
  }

  function demoLog(action, flow, extra) {
    const all = demoHistory();
    const mine = all.filter((entry) => entry.flow_id === (flow.id || flow.flow_id));
    const lastVersion = mine.reduce((highest, entry) => Math.max(highest, entry.version || 0), 0);
    const isContent = action === 'created' || action === 'saved';
    all.push(
      Object.assign(
        {
          id: all.reduce((highest, entry) => Math.max(highest, entry.id), 0) + 1,
          flow_id: flow.id || flow.flow_id,
          action: action,
          version: isContent ? lastVersion + 1 : lastVersion || null,
          slug: flow.slug,
          title: flow.title,
          summary: flow.summary,
          definition: flow.definition,
          actor_email: DEMO_USER,
          happened_at: new Date().toISOString(),
          note: '',
          ai_assisted: false,
          sources_confirmed: null,
        },
        extra || {}
      )
    );
    try {
      localStorage.setItem(DEMO_HISTORY_KEY, JSON.stringify(all.slice(-60)));
    } catch (error) {
      /* the browser's storage is full: carry on without the demo history */
    }
  }

  /* ---------- guides ---------- */

  /* Every guide, newest change first:
     [{ id, slug, title, summary, updated_at, published_at, published_slug,
        created_at, created_by, updated_by, published_by }]
     published_at is null for a guide that visitors cannot see.
     The three "..._by" values are email addresses (or '' if not recorded). */
  async function listFlows() {
    let flows;
    let published;
    let publishLog; // history entries for "published", newest first
    if (demo) {
      const data = store.demo.read();
      flows = data.flows;
      published = data.published;
      publishLog = demoHistory()
        .filter((entry) => entry.action === 'published')
        .reverse();
    } else {
      flows = await run(
        db().from('flows').select('id, slug, title, summary, updated_at, created_at, created_by_email, updated_by_email').order('updated_at', { ascending: false })
      );
      published = await run(db().from('published_flows').select('flow_id, slug, published_at'));
      publishLog = await run(db().from('flow_history').select('flow_id, actor_email').eq('action', 'published').order('id', { ascending: false }).limit(1000));
    }
    return flows
      .map((flow) => {
        const live = published.find((item) => item.flow_id === flow.id);
        const lastPublish = live ? publishLog.find((entry) => entry.flow_id === flow.id) : null;
        return {
          id: flow.id,
          slug: flow.slug,
          title: flow.title,
          summary: flow.summary,
          updated_at: flow.updated_at,
          published_at: live ? live.published_at : null,
          published_slug: live ? live.slug : null,
          created_at: flow.created_at || null,
          created_by: flow.created_by_email || '',
          updated_by: flow.updated_by_email || '',
          published_by: (lastPublish && lastPublish.actor_email) || '',
        };
      })
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  }

  /* One guide with all its steps, or null. */
  async function getFlow(id) {
    if (demo) return store.demo.read().flows.find((flow) => flow.id === id) || null;
    const rows = await run(db().from('flows').select('id, slug, title, summary, definition, updated_at').eq('id', id));
    return rows[0] || null;
  }

  /* Save a draft. With an id it updates that guide; without one it creates
     a new guide. Returns the saved guide (including its id).
     details (optional) goes into the history:
       { note: 'Restored version 3', aiAssisted: true } */
  async function saveFlow(flow, details) {
    const fields = {
      slug: flow.slug,
      title: flow.title,
      summary: flow.summary || '',
      definition: YLN.engine.cleanFlow(flow.definition),
    };
    const note = String((details && details.note) || '').slice(0, 500);
    const aiAssisted = !!(details && details.aiAssisted);

    if (demo) {
      const data = store.demo.read();
      if (data.flows.some((item) => item.slug === fields.slug && item.id !== flow.id)) throw friendly({ code: '23505' });
      let saved = data.flows.find((item) => item.id === flow.id);
      const isNew = !saved;
      const before = saved ? JSON.stringify([saved.slug, saved.title, saved.summary, saved.definition]) : '';
      if (!saved) {
        saved = { id: newId(), created_at: new Date().toISOString(), created_by_email: DEMO_USER };
        data.flows.push(saved);
      }
      Object.assign(saved, fields, { updated_at: new Date().toISOString(), updated_by_email: DEMO_USER });
      store.demo.write(data);
      /* Like the database: only add to the history if something changed. */
      if (isNew || before !== JSON.stringify([saved.slug, saved.title, saved.summary, saved.definition])) {
        demoLog(isNew ? 'created' : 'saved', saved, { note: note, ai_assisted: aiAssisted });
      }
      return saved;
    }

    /* change_note and change_ai are the "letterbox" the database empties
       into the history (see supabase/schema.sql, section 4). */
    const row = Object.assign({ change_note: note, change_ai: aiAssisted }, fields);
    const request = flow.id ? db().from('flows').update(row).eq('id', flow.id) : db().from('flows').insert(row);
    const rows = await run(request.select('id, slug, title, summary, definition, updated_at'));
    if (!rows.length) throw new Error('The guide could not be saved. It may have been deleted by someone else.');
    return rows[0];
  }

  /* Delete a guide completely (the published copy goes too). */
  async function deleteFlow(id) {
    if (demo) {
      const data = store.demo.read();
      const gone = data.flows.find((flow) => flow.id === id);
      data.flows = data.flows.filter((flow) => flow.id !== id);
      data.published = data.published.filter((item) => item.flow_id !== id);
      store.demo.write(data);
      if (gone) demoLog('deleted', gone);
      return;
    }
    await run(db().from('flows').delete().eq('id', id));
  }

  /* Copy the saved draft to the public "published" list.
     details (optional) goes into the history:
       { sourcesConfirmed: true, note: '...' }
     sourcesConfirmed records that the person ticked "I have checked this
     guide against its sources". */
  async function publishFlow(id, details) {
    const confirmed = !!(details && details.sourcesConfirmed);
    const note = String((details && details.note) || '').slice(0, 500);
    if (demo) {
      const data = store.demo.read();
      const flow = data.flows.find((item) => item.id === id);
      if (!flow) throw new Error('That guide no longer exists.');
      data.published = data.published.filter((item) => item.flow_id !== id);
      data.published.push({
        flow_id: id,
        slug: flow.slug,
        title: flow.title,
        summary: flow.summary,
        definition: YLN.engine.publicFlow(flow.definition), // visitors never get the sources
        published_at: new Date().toISOString(),
      });
      store.demo.write(data);
      demoLog('published', data.published[data.published.length - 1], { sources_confirmed: confirmed, note: note });
      return;
    }
    await run(db().rpc('publish_flow', { p_flow_id: id, p_sources_confirmed: confirmed, p_note: note }));
  }

  /* Hide a guide from visitors. The draft is kept. */
  async function unpublishFlow(id) {
    if (demo) {
      const data = store.demo.read();
      const gone = data.published.find((item) => item.flow_id === id);
      data.published = data.published.filter((item) => item.flow_id !== id);
      store.demo.write(data);
      if (gone) demoLog('unpublished', gone);
      return;
    }
    await run(db().from('published_flows').delete().eq('flow_id', id));
  }

  /* ---------- history ---------- */

  /* The columns of a history entry WITHOUT the (large) copy of the guide. */
  const HISTORY_COLUMNS = 'id, flow_id, action, version, slug, title, actor_email, happened_at, note, ai_assisted, sources_confirmed';

  function withoutCopy(entry) {
    const light = Object.assign({}, entry);
    delete light.definition;
    return light;
  }

  /* Everything that has happened to one guide, newest first. */
  async function listHistory(flowId) {
    if (demo) {
      return demoHistory()
        .filter((entry) => entry.flow_id === flowId)
        .reverse()
        .map(withoutCopy);
    }
    return run(db().from('flow_history').select(HISTORY_COLUMNS).eq('flow_id', flowId).order('id', { ascending: false }).limit(300));
  }

  /* One history entry INCLUDING the copy of the guide as it was then, or null. */
  async function getHistoryEntry(entryId) {
    if (demo) return demoHistory().find((entry) => entry.id === entryId) || null;
    const rows = await run(db().from('flow_history').select(HISTORY_COLUMNS + ', summary, definition').eq('id', entryId));
    return rows[0] || null;
  }

  /* The copy of a guide at a given draft version (the "saved" or "created"
     entry with that version number), or null. */
  async function getVersion(flowId, version) {
    if (demo) {
      return demoHistory().find((entry) => entry.flow_id === flowId && entry.version === version && (entry.action === 'created' || entry.action === 'saved')) || null;
    }
    const rows = await run(
      db()
        .from('flow_history')
        .select(HISTORY_COLUMNS + ', summary, definition')
        .eq('flow_id', flowId)
        .eq('version', version)
        .in('action', ['baseline', 'created', 'saved'])
        .limit(1)
    );
    return rows[0] || null;
  }

  /* The latest activity across ALL guides, including deleted ones, newest first. */
  async function listActivity() {
    if (demo) return demoHistory().reverse().map(withoutCopy);
    return run(db().from('flow_history').select(HISTORY_COLUMNS).order('id', { ascending: false }).limit(1000));
  }

  /* ---------- private or public? (the switch for the whole site) ----------
     Not available in demo mode: there is no database to lock. */

  const SITE_ACTIONS = ['site-private', 'site-public'];

  /* -> { isPrivate, changed }   changed = who flipped the switch last and
        when ({ actor_email, happened_at }), or null if it never has been.
     -> null if the database has no switch yet (older supabase/schema.sql). */
  async function getVisibility() {
    const { data, error } = await db().from('site_settings').select('is_private').limit(1);
    if (error) {
      if (error.code === 'PGRST205' || error.code === '42P01') return null; // the table is not there
      throw friendly(error);
    }
    const changes = await run(db().from('flow_history').select('actor_email, happened_at').in('action', SITE_ACTIONS).order('id', { ascending: false }).limit(1));
    return { isPrivate: !data.length || data[0].is_private !== false, changed: changes[0] || null };
  }

  /* Make the whole site private (true) or public (false). The database
     only accepts this from an admin, and writes it to the history itself. */
  async function setVisibility(isPrivate) {
    const rows = await run(db().from('site_settings').update({ is_private: !!isPrivate }).eq('id', true).select('is_private'));
    if (!rows.length) throw new Error('You do not have permission to do that. Try signing out and in again.');
  }

  /* ---------- AI assistant ----------
     The website never talks to the AI company directly, and never holds the
     AI key. It asks a small program inside your Supabase project (an "Edge
     Function", see supabase/functions/ai-assistant/index.ts). That program
     checks the caller is an admin, reads the trusted source pages, asks the
     AI, checks the AI's quotes against the pages, and sends back the result.

     request = { action: 'create' | 'suggest' | 'review', title, briefing, definition, stepId, instruction } */
  async function askAssistant(request) {
    if (demo) throw new Error('The AI assistant needs the database connection. It is not available in demo mode.');
    const token = await accessToken();
    let response;
    try {
      response = await fetch(store.supabaseUrl.replace(/\/+$/, '') + '/functions/v1/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, apikey: store.supabaseKey },
        body: JSON.stringify(request),
      });
    } catch (error) {
      throw new Error('Could not reach the AI assistant. Check your internet connection and try again.');
    }
    let result = null;
    try {
      result = await response.json();
    } catch (error) {
      /* not JSON: handled below */
    }
    if (response.status === 404) throw new Error('The AI assistant has not been set up yet. The README explains how (section "Set up the AI assistant").');
    if (!response.ok) throw new Error((result && (result.error || result.message || result.msg)) || 'The AI assistant could not answer (error ' + response.status + '). Please try again.');
    if (!result) throw new Error('The AI assistant sent back something unreadable. Please try again.');
    return result;
  }

  YLN.adminStore = {
    demo: demo,
    getSession: getSession,
    signIn: signIn,
    signOut: signOut,
    isAdmin: isAdmin,
    listFlows: listFlows,
    getFlow: getFlow,
    saveFlow: saveFlow,
    deleteFlow: deleteFlow,
    publishFlow: publishFlow,
    unpublishFlow: unpublishFlow,
    listHistory: listHistory,
    getHistoryEntry: getHistoryEntry,
    getVersion: getVersion,
    listActivity: listActivity,
    getVisibility: getVisibility,
    setVisibility: setVisibility,
    askAssistant: askAssistant,
  };
})();
