/* ==========================================================================
   admin-common.js  –  pieces shared by both admin pages
                       (admin/index.html and admin/editor.html)

     YLN.admin.start(options)   checks who is signed in, then shows the page
     YLN.admin.confirm(options) a "are you sure?" pop-up
     YLN.admin.toast(message)   a short message at the bottom of the screen

   REMINDER: hiding the page from people who are not signed in is only for
   convenience. The real lock is in the database (supabase/schema.sql).
   ========================================================================== */
(function () {
  'use strict';

  const YLN = (window.YLN = window.YLN || {});
  const { el, clear } = YLN.util;
  const adminStore = YLN.adminStore;

  /* Check sign-in, then show the right part of the page.
       options.app        element holding the admin screen (hidden until allowed)
       options.login      element holding the sign-in form (index page only)
       options.onReady    function to run once an admin is confirmed          */
  async function start(options) {
    const banner = document.getElementById('demo-banner');
    const userLabel = document.getElementById('admin-user');
    const signOutButton = document.getElementById('sign-out');

    if (adminStore.demo && banner) banner.hidden = false;

    signOutButton.addEventListener('click', async () => {
      await adminStore.signOut();
      window.location.href = 'index.html';
    });

    let session = null;
    let allowed = false;
    try {
      session = await adminStore.getSession();
      allowed = session ? await adminStore.isAdmin() : false;
    } catch (error) {
      showProblem(options.app, 'Could not check your sign-in', error.message);
      return;
    }

    if (!session) {
      if (options.login) showLogin(options);
      else window.location.href = 'index.html'; // the editor sends you to the sign-in page
      return;
    }

    if (!adminStore.demo) {
      userLabel.textContent = session.email;
      signOutButton.hidden = false;
    }

    if (!allowed) {
      showProblem(
        options.app,
        'This account is not an admin',
        'You are signed in as ' + session.email + ', but that account is not on the admin list. Ask the site owner to add you, then sign in again.'
      );
      return;
    }

    options.app.hidden = false;
    options.onReady();
  }

  function showProblem(container, title, text) {
    clear(container);
    container.appendChild(el('div', { class: 'empty-state' }, [el('h2', { text: title }), el('p', { text: text })]));
    container.hidden = false;
  }

  /* The sign-in form on admin/index.html */
  function showLogin(options) {
    const section = options.login;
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
        await adminStore.signIn(form.elements.email.value.trim(), form.elements.password.value);
        window.location.reload(); // start again, now signed in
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

  /* A pop-up asking the admin to confirm something.
     Returns a promise: true if they confirm, false if they cancel.
       confirm({ title, message, confirmLabel, danger, content })
     content is optional: extra paragraphs or lists shown under the message. */
  function confirm(options) {
    return new Promise((resolve) => {
      const dialog = el('dialog', { 'aria-labelledby': 'confirm-title' }, [
        el('h2', { id: 'confirm-title', text: options.title }),
        el('p', { text: options.message }),
        el('div', { class: 'dialog-content' }, options.content || []),
        el('div', { class: 'dialog-actions' }, [
          el('button', { type: 'button', class: 'btn btn-secondary', onclick: () => dialog.close('cancel') }, 'Cancel'),
          el(
            'button',
            { type: 'button', class: 'btn ' + (options.danger ? 'btn-danger' : 'btn-primary'), onclick: () => dialog.close('ok') },
            options.confirmLabel || 'OK'
          ),
        ]),
      ]);
      dialog.addEventListener('close', () => {
        const confirmed = dialog.returnValue === 'ok';
        dialog.remove();
        resolve(confirmed);
      });
      document.body.appendChild(dialog);
      dialog.showModal();
    });
  }

  /* A short message that appears at the bottom of the screen and fades away.
     type: 'success' (default) or 'error'. Screen readers announce it. */
  let toastTimer;
  function toast(message, type) {
    let box = document.getElementById('toast');
    if (!box) {
      box = el('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' });
      document.body.appendChild(box);
    }
    box.textContent = message;
    box.className = 'toast toast-show' + (type === 'error' ? ' toast-error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (box.className = 'toast'), type === 'error' ? 8000 : 4000);
  }

  YLN.admin = { start: start, confirm: confirm, toast: toast };
})();
