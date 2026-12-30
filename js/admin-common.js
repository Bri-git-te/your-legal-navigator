/* ==========================================================================
   admin-common.js  –  pieces shared by both admin pages
                       (admin/index.html and admin/editor.html)

     YLN.admin.start(options)   checks who is signed in, then shows the page
     YLN.admin.confirm(options) a "are you sure?" pop-up
     YLN.admin.toast(message)   a short message at the bottom of the screen
     YLN.admin.sourceNotice(flow)  a short summary of a guide's sources,
                                   shown in the "Publish?" pop-up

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
      const okButton = el(
        'button',
        { type: 'button', class: 'btn ' + (options.danger ? 'btn-danger' : 'btn-primary'), onclick: () => dialog.close('ok') },
        options.confirmLabel || 'OK'
      );
      /* options.mustTick = the text of a box that has to be ticked before
         the main button can be pressed (used for the publishing sign-off). */
      let tick = null;
      if (options.mustTick) {
        const box = el('input', { type: 'checkbox', id: 'confirm-tick' });
        okButton.disabled = true;
        box.addEventListener('change', () => {
          okButton.disabled = !box.checked;
        });
        tick = el('label', { class: 'check dialog-tick' }, [box, el('span', { text: options.mustTick })]);
      }
      const dialog = el('dialog', { 'aria-labelledby': 'confirm-title' }, [
        el('h2', { id: 'confirm-title', text: options.title }),
        el('p', { text: options.message }),
        el('div', { class: 'dialog-content' }, options.content || []),
        tick,
        el('div', { class: 'dialog-actions' }, [el('button', { type: 'button', class: 'btn btn-secondary', onclick: () => dialog.close('cancel') }, 'Cancel'), okButton]),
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

  /* The sentence a person agrees to when they publish. Their agreement is
     recorded in the history together with their account and the time. */
  const SIGN_OFF = 'I have checked this guide against its sources and I am happy for it to be published.';

  /* A short summary of how well a guide is backed by sources. */
  function sourceNotice(flow) {
    const summary = YLN.engine.sourceSummary(flow);
    const count = (number, one, many) => number + ' ' + (number === 1 ? one : many);
    const points = [];
    if (summary.missing.length) points.push(count(summary.missing.length, 'step has', 'steps have') + ' no source.');
    if (summary.unmatched.length) points.push(count(summary.unmatched.length, 'source', 'sources') + ' added by the AI could not be matched to the page.');
    if (summary.unchecked.length) points.push(count(summary.unchecked.length, 'source has', 'sources have') + ' not been ticked as checked.');
    if (!points.length) return el('p', { class: 'notice notice-success source-notice', text: 'Every step has a source, and every source is ticked as checked.' });
    return el('div', { class: 'notice source-notice' }, [
      el('strong', { text: 'Before you publish:' }),
      el('ul', {}, points.map((point) => el('li', { text: point }))),
      el('p', { text: 'You can still publish. Open Checks in the editor to see which steps these are.' }),
    ]);
  }

  YLN.admin = { start: start, confirm: confirm, toast: toast, sourceNotice: sourceNotice, SIGN_OFF: SIGN_OFF };
})();
