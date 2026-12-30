/* ==========================================================================
   admin-store.js  –  everything the ADMIN AREA does with data:
                      signing in, and creating / saving / publishing /
                      deleting guides.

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
  const demo = store.mode === 'demo';
  let client = null; // the Supabase connection (created the first time it is needed)

  function db() {
    if (!client) {
      client = window.supabase.createClient(store.supabaseUrl, store.supabaseKey, {
        auth: {
          /* Keep the sign-in only for this browser tab. Closing the tab signs
             the admin out, which is safer on shared computers. */
          storage: window.sessionStorage,
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
        },
      });
    }
    return client;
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
    const { data } = await db().auth.getSession();
    return data && data.session ? { email: data.session.user.email } : null;
  }

  async function signIn(email, password) {
    if (demo) return;
    const { error } = await db().auth.signInWithPassword({ email: email, password: password });
    if (error) {
      /* Deliberately vague, so the page never reveals which emails exist. */
      if (error.status === 400 || /invalid/i.test(error.message)) throw new Error('That email and password were not recognised.');
      if (error.status === 429) throw new Error('Too many attempts. Please wait a few minutes and try again.');
      throw friendly(error);
    }
  }

  async function signOut() {
    if (demo) return;
    await db().auth.signOut();
  }

  /* Is the signed-in person on the admin list? (They can only see their own
     row in the "admins" table, so a row coming back means "yes".) */
  async function isAdmin() {
    if (demo) return true;
    const { data } = await db().auth.getSession();
    if (!data || !data.session) return false;
    const rows = await run(db().from('admins').select('user_id').eq('user_id', data.session.user.id));
    return rows.length > 0;
  }

  /* ---------- guides ---------- */

  /* Every guide, newest change first:
     [{ id, slug, title, summary, updated_at, published_at, published_slug }]
     published_at is null for a guide that visitors cannot see. */
  async function listFlows() {
    let flows;
    let published;
    if (demo) {
      const data = store.demo.read();
      flows = data.flows;
      published = data.published;
    } else {
      flows = await run(db().from('flows').select('id, slug, title, summary, updated_at').order('updated_at', { ascending: false }));
      published = await run(db().from('published_flows').select('flow_id, slug, published_at'));
    }
    return flows
      .map((flow) => {
        const live = published.find((item) => item.flow_id === flow.id);
        return {
          id: flow.id,
          slug: flow.slug,
          title: flow.title,
          summary: flow.summary,
          updated_at: flow.updated_at,
          published_at: live ? live.published_at : null,
          published_slug: live ? live.slug : null,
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
     a new guide. Returns the saved guide (including its id). */
  async function saveFlow(flow) {
    const fields = {
      slug: flow.slug,
      title: flow.title,
      summary: flow.summary || '',
      definition: YLN.engine.cleanFlow(flow.definition),
    };

    if (demo) {
      const data = store.demo.read();
      if (data.flows.some((item) => item.slug === fields.slug && item.id !== flow.id)) throw friendly({ code: '23505' });
      let saved = data.flows.find((item) => item.id === flow.id);
      if (!saved) {
        saved = { id: newId() };
        data.flows.push(saved);
      }
      Object.assign(saved, fields, { updated_at: new Date().toISOString() });
      store.demo.write(data);
      return saved;
    }

    const request = flow.id ? db().from('flows').update(fields).eq('id', flow.id) : db().from('flows').insert(fields);
    const rows = await run(request.select('id, slug, title, summary, definition, updated_at'));
    if (!rows.length) throw new Error('The guide could not be saved. It may have been deleted by someone else.');
    return rows[0];
  }

  /* Delete a guide completely (the published copy goes too). */
  async function deleteFlow(id) {
    if (demo) {
      const data = store.demo.read();
      data.flows = data.flows.filter((flow) => flow.id !== id);
      data.published = data.published.filter((item) => item.flow_id !== id);
      store.demo.write(data);
      return;
    }
    await run(db().from('flows').delete().eq('id', id));
  }

  /* Copy the saved draft to the public "published" list. */
  async function publishFlow(id) {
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
        definition: flow.definition,
        published_at: new Date().toISOString(),
      });
      store.demo.write(data);
      return;
    }
    await run(db().rpc('publish_flow', { p_flow_id: id }));
  }

  /* Hide a guide from visitors. The draft is kept. */
  async function unpublishFlow(id) {
    if (demo) {
      const data = store.demo.read();
      data.published = data.published.filter((item) => item.flow_id !== id);
      store.demo.write(data);
      return;
    }
    await run(db().from('published_flows').delete().eq('flow_id', id));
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
  };
})();
