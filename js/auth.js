/* ==========================================================================
   auth.js  –  SIGNING IN, shared by the whole site

   Two parts of the site use the same sign-in:
     - the admin area            (js/admin-store.js, js/admin-common.js)
     - the "private preview"     (js/gate.js) – while the site is private,
                                  visitor pages ask people to sign in first

   Sign-in is done by Supabase. Accounts are created by the site owner in
   the Supabase dashboard; nobody can sign themselves up from the website.

   The sign-in is kept only for the current browser tab (sessionStorage).
   Closing the tab signs the person out, which is safer on shared computers.

   SECURITY: nothing in this file protects any data. It only gets a person
   their "pass" (a token). The DATABASE decides what each pass may see or
   change – see supabase/schema.sql.
   ========================================================================== */
(function () {
  'use strict';

  const YLN = (window.YLN = window.YLN || {});
  const store = YLN.store;

  /* The name the sign-in is saved under in this tab. Chosen by us (rather
     than left to the library) so that hasStoredSession() can look for it. */
  const STORAGE_KEY = 'yln-auth';

  /* Where the Supabase library lives: next to this file, in js/vendor/.
     Worked out from this file's own address so that it is right both on
     visitor pages (js/…) and on admin pages (../js/…). */
  const LIBRARY = document.currentScript ? new URL('vendor/supabase.js', document.currentScript.src).href : 'js/vendor/supabase.js';

  let supabaseClient = null; // the connection (created the first time it is needed)
  let loading = null; // the library being fetched, so we only fetch it once

  /* Fetch the Supabase library if this page does not have it yet.
     Admin pages include it themselves. Visitor pages do NOT, so that
     ordinary visitors never have to download it: only the private preview
     calls load(). */
  function load() {
    if (window.supabase) return Promise.resolve();
    if (!loading) {
      loading = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = LIBRARY;
        script.onload = () => resolve();
        script.onerror = () => {
          loading = null;
          reject(new Error('The sign-in could not be loaded. Check your internet connection and try again.'));
        };
        document.head.appendChild(script);
      });
    }
    return loading;
  }

  /* The connection to Supabase. Call load() first on pages that do not
     include js/vendor/supabase.js themselves. */
  function client() {
    if (!supabaseClient) {
      supabaseClient = window.supabase.createClient(store.supabaseUrl, store.supabaseKey, {
        auth: {
          storage: window.sessionStorage, // this tab only (see the top of this file)
          storageKey: STORAGE_KEY,
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
        },
      });
    }
    return supabaseClient;
  }

  /* A quick look, without loading anything: does this tab seem to hold a
     sign-in? (It may turn out to have expired; getSession() finds that out.) */
  function hasStoredSession() {
    try {
      return !!window.sessionStorage.getItem(STORAGE_KEY);
    } catch (error) {
      return false; // storage is blocked in this browser
    }
  }

  /* Who is signed in?  -> { id, email, token }  or null */
  async function getSession() {
    const { data } = await client().auth.getSession();
    const session = data && data.session;
    return session ? { id: session.user.id, email: session.user.email, token: session.access_token } : null;
  }

  async function signIn(email, password) {
    const { error } = await client().auth.signInWithPassword({ email: email, password: password });
    if (!error) return;
    /* Deliberately vague, so the page never reveals which emails exist. */
    if (error.status === 400 || /invalid/i.test(error.message || '')) throw new Error('That email and password were not recognised.');
    if (error.status === 429) throw new Error('Too many attempts. Please wait a few minutes and try again.');
    if (/fetch|network/i.test(error.message || '')) throw new Error('Could not reach the sign-in service. Check your internet connection and try again.');
    throw new Error('Signing in did not work. Please try again.');
  }

  async function signOut() {
    await client().auth.signOut();
  }

  /* Make a sign-in form work. The form needs fields named "email" and
     "password", a submit button, and an element marked data-login-error.
       signInWith(email, password)  does the signing in
       onSignedIn()                 runs once it has worked                */
  function wireLogin(section, signInWith, onSignedIn) {
    const form = section.querySelector('form');
    const message = section.querySelector('[data-login-error]');
    const button = form.querySelector('button[type="submit"]');
    section.hidden = false;
    form.elements.email.focus();

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      message.hidden = true;
      button.disabled = true;
      button.textContent = 'Signing in…';
      try {
        await signInWith(form.elements.email.value.trim(), form.elements.password.value);
        onSignedIn();
      } catch (error) {
        message.textContent = error.message;
        message.hidden = false;
        button.disabled = false;
        button.textContent = 'Sign in';
        form.elements.password.value = '';
        form.elements.password.focus();
      }
    });
  }

  YLN.auth = {
    load: load,
    client: client,
    hasStoredSession: hasStoredSession,
    getSession: getSession,
    signIn: signIn,
    signOut: signOut,
    wireLogin: wireLogin,
  };
})();
