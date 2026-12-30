/* ==========================================================================
   admin-visibility.js  –  the "Who can see the site" box at the top of
                           admin/index.html

   One switch for the whole visitor-facing site:

     PRIVATE  only people who sign in can see it. Everyone else gets a
              sign-in screen (js/gate.js), and the database refuses to hand
              out any guides to them (supabase/schema.sql, section 3b).
     PUBLIC   anyone can see the site and every published guide.

   Any admin can flip the switch. Each change is written to the activity
   log by the database, with who did it and when.
   ========================================================================== */
(function () {
  'use strict';

  const YLN = (window.YLN = window.YLN || {});
  const { el, clear, formatDateTime } = YLN.util;
  const adminStore = YLN.adminStore;

  /* Fill in the box.
       box        the element to fill (it starts hidden)
       onChange   function to run after the switch has been flipped        */
  async function show(box, onChange) {
    if (adminStore.demo) return; // demo mode has no database to lock

    let state;
    try {
      state = await adminStore.getVisibility();
    } catch (error) {
      return fill(box, [el('h2', { text: 'Who can see the site' }), el('p', { class: 'notice', text: 'This could not be checked. ' + error.message })]);
    }

    if (!state) {
      return fill(box, [
        el('h2', { text: 'Who can see the site' }),
        el('p', {
          class: 'notice',
          text: 'Anyone can see the site at the moment. To be able to keep it private while you build it, run the new supabase/schema.sql once (README, section 6.7), then reload this page.',
        }),
      ]);
    }

    const isPrivate = state.isPrivate;
    const button = el(
      'button',
      { type: 'button', class: 'btn btn-secondary btn-small', id: 'visibility-button', onclick: () => change(!isPrivate) },
      isPrivate ? 'Make the site public…' : 'Make the site private…'
    );

    fill(box, [
      el('div', { class: 'visibility-head' }, [
        el('h2', { text: 'Who can see the site' }),
        el('span', { class: 'badge ' + (isPrivate ? 'badge-draft' : 'badge-live'), id: 'visibility-state', text: isPrivate ? 'Private' : 'Public' }),
      ]),
      el('p', {
        text: isPrivate
          ? 'Only people who sign in. Everyone else sees a sign-in screen, and the database does not give them any guides. Use “View site” at the top to see the site as it will look.'
          : 'Everyone. Anyone can open the site and every published guide without signing in.',
      }),
      state.changed ? el('p', { class: 'field-hint', text: 'Last changed ' + formatDateTime(state.changed.happened_at) + ' by ' + (state.changed.actor_email || 'person not recorded') + '.' }) : null,
      button,
    ]);

    async function change(makePrivate) {
      const ok = await YLN.admin.confirm(
        makePrivate
          ? {
              title: 'Make the site private?',
              message: 'Visitors will see a sign-in screen instead of the guides, straight away. Only people with an account will be able to get in. Nothing is deleted or unpublished.',
              confirmLabel: 'Make private',
            }
          : {
              title: 'Make the site public?',
              message: 'Anyone will be able to open the site and every guide that is published, straight away and without signing in. Drafts stay hidden.',
              confirmLabel: 'Make public',
              mustTick: 'I understand that every published guide will be open to everyone.',
            }
      );
      if (!ok) return;
      button.disabled = true;
      try {
        await adminStore.setVisibility(makePrivate);
        YLN.admin.toast(makePrivate ? 'The site is now private.' : 'The site is now public.');
      } catch (error) {
        YLN.admin.toast(error.message, 'error');
      }
      await show(box, onChange); // show what the database says now
      if (onChange) onChange();
    }
  }

  function fill(box, children) {
    clear(box);
    children.forEach((child) => child && box.appendChild(child));
    box.hidden = false;
  }

  YLN.visibility = { show: show };
})();
