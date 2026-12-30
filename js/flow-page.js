/* ==========================================================================
   flow-page.js  –  runs on flow.html: loads ONE guide and starts it

   The guide is chosen by the page address, for example:
     flow.html?flow=small-claims
   ========================================================================== */
(function () {
  'use strict';

  const { el, clear, queryParam } = YLN.util;
  const root = document.getElementById('flow-root');
  const slug = queryParam('flow');

  /* Show a friendly message instead of the guide. */
  function showMessage(title, text) {
    clear(root);
    root.appendChild(
      el('div', { class: 'empty-state' }, [
        el('h2', { text: title }),
        el('p', { text: text }),
        el('a', { class: 'btn btn-primary', href: 'index.html' }, 'See all guides'),
      ])
    );
  }

  /* Only allow simple names (letters, numbers, dashes) in the address. */
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) {
    showMessage('Guide not found', 'This link does not point to a guide. It may be out of date.');
    return;
  }

  /* gate.js says when to start (see that file: the private preview). */
  YLN.gate.ready
    .then(() => YLN.store.getPublished(slug))
    .then((guide) => {
      if (!guide) {
        showMessage('Guide not found', 'This guide may have been moved or removed.');
        return;
      }
      document.title = guide.title + ' – Your Legal Navigator';
      clear(root);
      YLN.runner.mount(root, guide.definition, {
        title: guide.title,
        storageKey: 'yln-progress-' + slug, // remembers your place until the tab is closed
      });
    })
    .catch(() => {
      showMessage('The guide could not be loaded', 'Please check your internet connection and try again.');
    });
})();
