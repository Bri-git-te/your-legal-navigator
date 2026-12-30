/* ==========================================================================
   gate.js  –  the PRIVATE PREVIEW: keeps the visitor pages behind a sign-in
               while the site is still being built

   It runs on index.html, flow.html and privacy.html.

   The switch is in the admin area ("Who can see the site"):

     PUBLIC   this file gets out of the way and the page appears as normal.
     PRIVATE  people who have not signed in get a sign-in screen instead of
              the page. People who have signed in see the site exactly as
              the public will, with a thin "Private preview" bar on top.

   Other files wait for the gate before they fetch anything:
       YLN.gate.ready.then(() => { … })

   SECURITY: the sign-in screen is the polite part, not the lock. Page code
   can always be read or changed by whoever is looking at it. The LOCK is in
   the database (supabase/schema.sql, section 3b): while the site is private
   it does not give any guide to someone who has not signed in, whatever
   they do to this page.

   SPEED: ordinary visitors of a public site never download the Supabase
   library. For them the gate is one very small extra request, made at the
   same time as the request for the guides.
   ========================================================================== */
(function () {
  'use strict';

  const YLN = (window.YLN = window.YLN || {});
  const { el, clear } = YLN.util;
  const store = YLN.store;
  const auth = YLN.auth;
  const main = document.getElementById('main');

  /* The page starts with its main part hidden (class "gate-wait" on <body>,
     see css/site.css) so that nothing flashes up before we know whether
     the site is private. open() shows it. */
  function open() {
    document.body.classList.remove('gate-wait');
  }

  /* Demo mode (js/config.js is empty): there is nothing to protect. */
  if (store.mode === 'demo') {
    open();
    YLN.gate = { ready: Promise.resolve() };
    return;
  }

  const signedInBefore = auth.hasStoredSession();
  const status = store.siteIsPrivate();

  /* When may the page start fetching guides?
       - Someone who has NOT signed in: straight away. If the site is public
         that saves time; if it is private the database simply gives them
         nothing, and the sign-in screen replaces the page.
       - Someone who HAS signed in: once we know whether their pass is
         needed, and it is ready to be shown to the database.              */
  const ready = signedInBefore ? status.then((isPrivate) => (isPrivate ? usePass() : null)) : Promise.resolve();
  YLN.gate = { ready: ready };

  Promise.all([status, ready])
    .then(([isPrivate, session]) => {
      if (!isPrivate) return open(); // PUBLIC: nothing more to do
      askSearchEnginesToStayAway();
      if (session) {
        showPreviewBar(session.email);
        open();
      } else {
        showSignIn();
      }
    })
    .catch((error) => showProblem(error.message));

  /* Fetch the sign-in library, find this tab's sign-in and hand its pass to
     store.js.  -> { email } or null if the sign-in has run out. */
  async function usePass() {
    await auth.load();
    const session = await auth.getSession();
    if (session) store.useToken(session.token);
    return session;
  }

  /* ---------- what a private site shows ---------- */

  /* Replace the page with the sign-in form (the same one as the admin area). */
  function showSignIn() {
    document.title = 'Sign in – Your Legal Navigator';
    const section = el('section', { class: 'login-card', id: 'login' }, [
      el('h1', { text: 'Sign in to preview' }),
      el('p', { class: 'field-hint', text: 'This site is still being built and is not open to the public yet. If you have been given an account, sign in to see it.' }),
      el('form', { novalidate: true }, [
        el('p', { class: 'notice notice-error', 'data-login-error': true, role: 'alert', hidden: true }),
        el('div', { class: 'field' }, [
          el('label', { for: 'login-email', text: 'Email' }),
          el('input', { class: 'input', id: 'login-email', name: 'email', type: 'email', autocomplete: 'username', required: true }),
        ]),
        el('div', { class: 'field' }, [
          el('label', { for: 'login-password', text: 'Password' }),
          el('input', { class: 'input', id: 'login-password', name: 'password', type: 'password', autocomplete: 'current-password', required: true }),
        ]),
        el('div', { class: 'login-actions' }, el('button', { type: 'submit', class: 'btn btn-primary' }, 'Sign in')),
      ]),
      el('p', { class: 'field-hint login-foot', text: 'You stay signed in until you close this tab.' }),
    ]);
    clear(main);
    main.appendChild(section);
    open();

    const signIn = async (email, password) => {
      await auth.load(); // fetched only now, when somebody actually signs in
      await auth.signIn(email, password);
    };
    auth.wireLogin(section, signIn, () => window.location.reload()); // start again, now signed in
  }

  /* The thin bar that tells a signed-in person they are looking at a
     private site, with a way to sign out. */
  function showPreviewBar(email) {
    const signOut = el('button', { type: 'button', class: 'preview-bar-button', id: 'preview-sign-out' }, 'Sign out');
    signOut.addEventListener('click', async () => {
      signOut.disabled = true;
      await auth.signOut();
      window.location.reload();
    });
    const bar = el('div', { class: 'preview-bar', id: 'preview-bar', role: 'region', 'aria-label': 'Private preview' }, [
      el('div', { class: 'wrap' }, [
        el('p', {}, [el('strong', { text: 'Private preview.' }), ' Only people who sign in can see this site. Signed in as ' + email + '.']),
        signOut,
      ]),
    ]);
    const header = document.querySelector('.site-header');
    header.parentNode.insertBefore(bar, header);
  }

  function showProblem(message) {
    clear(main);
    main.appendChild(
      el('div', { class: 'wrap wrap-narrow' }, [
        el('div', { class: 'empty-state' }, [
          el('h2', { text: 'The site could not be loaded' }),
          el('p', { text: /error \d+/.test(message) ? message : 'Please check your internet connection and try again.' }),
          el('button', { type: 'button', class: 'btn btn-primary', onclick: () => window.location.reload() }, 'Try again'),
        ]),
      ])
    );
    open();
  }

  /* A private site should not turn up in search results. */
  function askSearchEnginesToStayAway() {
    document.head.appendChild(el('meta', { name: 'robots', content: 'noindex, nofollow' }));
  }
})();
