/* ==========================================================================
   home.js  –  runs on index.html: shows the list of published guides
   ========================================================================== */
(function () {
  'use strict';

  const { el, clear } = YLN.util;
  const container = document.getElementById('guide-list');

  /* gate.js says when to start (see that file: the private preview). */
  YLN.gate.ready
    .then(() => YLN.store.listPublished())
    .then((guides) => {
      clear(container);

      if (!guides.length) {
        container.appendChild(
          el('div', { class: 'empty-state' }, [
            el('h2', { text: 'No guides yet' }),
            el('p', { text: 'Guides will appear here as soon as they are published. Please check back soon.' }),
          ])
        );
        return;
      }

      const list = el('ul', { class: 'guide-list' });
      guides.forEach((guide) => {
        list.appendChild(
          el(
            'li',
            {},
            el('a', { class: 'guide-link', href: 'flow.html?flow=' + encodeURIComponent(guide.slug) }, [
              el('h3', { text: guide.title }),
              guide.summary ? el('p', { text: guide.summary }) : null,
              el('span', { class: 'guide-go', 'aria-hidden': 'true', text: 'Start →' }),
            ])
          )
        );
      });
      container.appendChild(list);
    })
    .catch(() => {
      clear(container);
      container.appendChild(
        el('div', { class: 'empty-state' }, [
          el('h2', { text: 'The guides could not be loaded' }),
          el('p', { text: 'Please check your internet connection and try again.' }),
          el('button', { type: 'button', class: 'btn btn-primary', onclick: () => window.location.reload() }, 'Try again'),
        ])
      );
    });
})();
