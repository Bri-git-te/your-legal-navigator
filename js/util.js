/* ==========================================================================
   util.js  –  small helper functions shared by every page

   Everything in this project lives inside one global object called YLN
   (short for Your Legal Navigator), so the files can find each other
   without any build tools:  YLN.util, YLN.engine, YLN.store, YLN.runner …

   SECURITY NOTE: text written by admins or typed by visitors is always put
   on the page with textContent (plain text). We never use innerHTML, so
   nobody can sneak code into a page through a guide or an answer.
   ========================================================================== */
(function () {
  'use strict';

  const YLN = (window.YLN = window.YLN || {});

  /* Create an HTML element.
       el('p', { class: 'note' }, 'Hello')
       el('button', { type: 'button', onclick: fn }, 'Save')
     attrs: "class", "text", on… event handlers, or any HTML attribute.
     children: a string, an element, or a list of those. */
  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([name, value]) => {
      if (value === null || value === undefined || value === false) return;
      if (name === 'class') node.className = value;
      else if (name === 'text') node.textContent = value;
      else if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
      else if (value === true) node.setAttribute(name, '');
      else node.setAttribute(name, value);
    });
    append(node, children);
    return node;
  }

  /* Add children (text, elements, or lists of them) to an element. */
  function append(node, children) {
    if (children === null || children === undefined || children === false) return;
    if (Array.isArray(children)) children.forEach((child) => append(node, child));
    else if (children instanceof Node) node.appendChild(children);
    else node.appendChild(document.createTextNode(String(children)));
  }

  /* Remove everything inside an element. */
  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  /* Only allow ordinary web, email and phone links. This blocks dangerous
     addresses such as "javascript:…". Returns '' if the link is not allowed. */
  function safeUrl(url) {
    const value = String(url || '').trim();
    return /^(https?:\/\/|mailto:|tel:)/i.test(value) ? value : '';
  }

  /* Turn simple text written by an admin into safe page content.
     Supported formatting (explained to admins in the editor):
       - a blank line starts a new paragraph
       - lines starting with "- " become a bullet list
       - **bold text**
       - [link text](https://example.org)                                  */
  function renderRichText(text) {
    const container = el('div', { class: 'rich-text' });
    const blocks = String(text || '')
      .replace(/\r\n/g, '\n')
      .split(/\n\s*\n/)
      .map((block) => block.trim())
      .filter(Boolean);

    blocks.forEach((block) => {
      const lines = block.split('\n');
      const isList = lines.every((line) => /^\s*[-*]\s+/.test(line));
      if (isList) {
        const list = el('ul');
        lines.forEach((line) => {
          const item = el('li');
          appendInline(item, line.replace(/^\s*[-*]\s+/, ''));
          list.appendChild(item);
        });
        container.appendChild(list);
      } else {
        const paragraph = el('p');
        lines.forEach((line, index) => {
          if (index > 0) paragraph.appendChild(el('br'));
          appendInline(paragraph, line);
        });
        container.appendChild(paragraph);
      }
    });
    return container;
  }

  /* Handle **bold** and [links](https://…) inside one line of text. */
  function appendInline(parent, text) {
    const pattern = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
    let position = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      if (match.index > position) parent.appendChild(document.createTextNode(text.slice(position, match.index)));
      if (match[1] !== undefined) {
        parent.appendChild(el('strong', { text: match[1] }));
      } else {
        const url = safeUrl(match[3]);
        if (url) parent.appendChild(externalLink(url, match[2]));
        else parent.appendChild(document.createTextNode(match[2]));
      }
      position = pattern.lastIndex;
    }
    if (position < text.length) parent.appendChild(document.createTextNode(text.slice(position)));
  }

  /* A link that opens in a new tab without giving the other site any access
     to this page ("noopener noreferrer"). */
  function externalLink(url, label) {
    const isWeb = /^https?:/i.test(url);
    return el('a', { href: url, target: isWeb ? '_blank' : null, rel: isWeb ? 'noopener noreferrer' : null }, [
      label,
      isWeb ? el('span', { class: 'sr-only', text: ' (opens in a new tab)' }) : null,
    ]);
  }

  /* "My Guide Title!" -> "my-guide-title" (used for web addresses). */
  function slugify(text) {
    return String(text || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
  }

  /* 2026-12-30 -> "30 December 2026" */
  function formatDate(value) {
    const date = value instanceof Date ? value : new Date(String(value).length === 10 ? value + 'T12:00:00' : value);
    if (isNaN(date.getTime())) return String(value || '');
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  /* 2026-12-30T09:15:00Z -> "30 Dec 2026, 09:15" */
  function formatDateTime(value) {
    const date = new Date(value);
    if (isNaN(date.getTime())) return '';
    return date.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  /* Make the browser download a file created on this page. */
  function downloadFile(fileName, mimeType, content) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = el('a', { href: url, download: fileName });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /* Read one value from the page address, e.g. ?flow=small-claims */
  function queryParam(name) {
    return new URLSearchParams(window.location.search).get(name) || '';
  }

  /* Wait until the user stops typing before running something expensive. */
  function debounce(fn, delay) {
    let timer;
    return function () {
      clearTimeout(timer);
      timer = setTimeout(fn, delay);
    };
  }

  YLN.util = { el, append, clear, safeUrl, renderRichText, externalLink, slugify, formatDate, formatDateTime, downloadFile, queryParam, debounce };
})();
