/* ==========================================================================
   flow-map.js  –  draws a simple picture (map) of a guide for admins

   Each step is a box. Arrows show where each step can lead. The first step
   is at the top; steps further down are reached later. Clicking a box opens
   that step in the editor.

   The picture is an SVG drawn with code. It is read-only: you change the
   paths in the step forms, and the map updates.

     YLN.flowMap.render(container, flow, { onSelect })
   ========================================================================== */
(function () {
  'use strict';

  const YLN = (window.YLN = window.YLN || {});
  const engine = YLN.engine;
  const SVG = 'http://www.w3.org/2000/svg';

  /* Sizes, in pixels */
  const BOX_WIDTH = 200;
  const BOX_HEIGHT = 58;
  const GAP_X = 28; // space between boxes side by side
  const GAP_Y = 76; // space between rows
  const PADDING = 24;

  /* Create an SVG element (SVG needs its own special way of creating elements). */
  function svgEl(tag, attrs, text) {
    const node = document.createElementNS(SVG, tag);
    Object.entries(attrs || {}).forEach(([name, value]) => node.setAttribute(name, value));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function shorten(text, max) {
    const value = String(text || '');
    return value.length > max ? value.slice(0, max - 1).trimEnd() + '…' : value;
  }

  /* Work out which row each step belongs in: the first step is row 0, steps
     it leads to are row 1, and so on. Steps nothing leads to go at the end. */
  function buildRows(flow) {
    const rowOf = {};
    const rows = [];
    const queue = [];
    if (engine.findStep(flow, flow.start)) {
      rowOf[flow.start] = 0;
      queue.push(flow.start);
    }
    while (queue.length) {
      const id = queue.shift();
      const row = rowOf[id];
      (rows[row] = rows[row] || []).push(id);
      engine.outgoing(engine.findStep(flow, id)).forEach((edge) => {
        if (edge.to && engine.findStep(flow, edge.to) && rowOf[edge.to] === undefined) {
          rowOf[edge.to] = row + 1;
          queue.push(edge.to);
        }
      });
    }
    const unconnected = flow.steps.filter((step) => rowOf[step.id] === undefined).map((step) => step.id);
    return { rows: rows, unconnected: unconnected };
  }

  function render(container, flow, options) {
    const settings = options || {};
    YLN.util.clear(container);
    if (!flow.steps.length) return;

    const layout = buildRows(flow);
    const allRows = layout.rows.slice();
    /* Unconnected steps: up to 4 per row, underneath everything else. */
    const firstLooseRow = allRows.length;
    for (let i = 0; i < layout.unconnected.length; i += 4) allRows.push(layout.unconnected.slice(i, i + 4));

    const widest = Math.max.apply(null, allRows.map((row) => row.length));
    const width = PADDING * 2 + widest * BOX_WIDTH + (widest - 1) * GAP_X + 80; // 80 = room for arrows that loop back
    const height = PADDING * 2 + allRows.length * BOX_HEIGHT + (allRows.length - 1) * GAP_Y;

    /* Position of every box: { x, y } is its top-left corner. */
    const position = {};
    allRows.forEach((row, rowIndex) => {
      const rowWidth = row.length * BOX_WIDTH + (row.length - 1) * GAP_X;
      const left = (width - 80 - rowWidth) / 2;
      row.forEach((id, index) => {
        position[id] = { x: left + index * (BOX_WIDTH + GAP_X), y: PADDING + rowIndex * (BOX_HEIGHT + GAP_Y), row: rowIndex };
      });
    });

    const svg = svgEl('svg', {
      class: 'flow-map',
      width: width,
      height: height,
      viewBox: '0 0 ' + width + ' ' + height,
      role: 'group',
      'aria-label': 'Map of this guide. Each box is a step. Use the list of steps for a text version.',
    });

    /* The arrow head used at the end of every line */
    const defs = svgEl('defs');
    const marker = svgEl('marker', { id: 'map-arrow', viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' });
    marker.appendChild(svgEl('path', { d: 'M0 0 L10 5 L0 10 z', class: 'map-arrow-head' }));
    defs.appendChild(marker);
    svg.appendChild(defs);

    const edgeLayer = svgEl('g');
    const labelLayer = svgEl('g');
    const nodeLayer = svgEl('g');
    svg.appendChild(edgeLayer);
    svg.appendChild(nodeLayer);
    svg.appendChild(labelLayer);

    /* ---- arrows ---- */
    flow.steps.forEach((step) => {
      /* If several answers lead to the same step, draw one arrow with a joined label. */
      const merged = {};
      engine.outgoing(step).forEach((edge) => {
        if (!edge.to || !position[edge.to]) return;
        (merged[edge.to] = merged[edge.to] || []).push(edge.label);
      });

      Object.keys(merged).forEach((targetId) => {
        const from = position[step.id];
        const to = position[targetId];
        const label = merged[targetId].filter(Boolean).join(' / ');
        let path;
        let labelPoint;

        if (to.row > from.row) {
          /* Normal case: a curve from the bottom of one box to the top of a lower box. */
          const x1 = from.x + BOX_WIDTH / 2;
          const y1 = from.y + BOX_HEIGHT;
          const x2 = to.x + BOX_WIDTH / 2;
          const y2 = to.y - 2;
          const bend = GAP_Y / 2;
          path = 'M' + x1 + ' ' + y1 + ' C' + x1 + ' ' + (y1 + bend) + ' ' + x2 + ' ' + (y2 - bend) + ' ' + x2 + ' ' + y2;
          labelPoint = { x: x1 + (x2 - x1) * 0.72, y: y1 + (y2 - y1) * 0.72 };
        } else {
          /* The arrow goes back up (or sideways): loop around the right-hand side. */
          const x1 = from.x + BOX_WIDTH;
          const y1 = from.y + BOX_HEIGHT / 2;
          const x2 = to.x + BOX_WIDTH + 2;
          const y2 = to.y + BOX_HEIGHT / 2;
          const out = Math.max(x1, x2) + 50;
          path = 'M' + x1 + ' ' + y1 + ' C' + out + ' ' + y1 + ' ' + out + ' ' + y2 + ' ' + x2 + ' ' + y2;
          labelPoint = { x: out - 14, y: (y1 + y2) / 2 };
        }

        const line = svgEl('path', { d: path, class: 'map-edge' + (to.row > from.row ? '' : ' map-edge-back'), 'marker-end': 'url(#map-arrow)' });
        edgeLayer.appendChild(line);
        if (label) {
          const text = svgEl('text', { x: labelPoint.x, y: labelPoint.y, class: 'map-edge-label', 'text-anchor': 'middle' }, shorten(label, 26));
          text.appendChild(svgEl('title', {}, label));
          labelLayer.appendChild(text);
        }
      });
    });

    /* ---- boxes ---- */
    flow.steps.forEach((step, index) => {
      const spot = position[step.id];
      if (!spot) return;
      const typeLabel = engine.STEP_TYPES[step.type].label;
      const isStart = step.id === flow.start;
      const isLoose = spot.row >= firstLooseRow;
      const group = svgEl('g', {
        class: 'map-node map-node-' + step.type + (isLoose ? ' map-node-loose' : ''),
        transform: 'translate(' + spot.x + ' ' + spot.y + ')',
        tabindex: '0',
        role: 'button',
        'aria-label': 'Step ' + (index + 1) + ', ' + typeLabel + ': ' + (step.title || 'Untitled') + (isLoose ? ' (not connected)' : ''),
      });
      group.appendChild(svgEl('title', {}, (step.title || 'Untitled') + (isLoose ? ' (no path leads here)' : '')));
      group.appendChild(svgEl('rect', { width: BOX_WIDTH, height: BOX_HEIGHT, rx: step.type === 'branch' ? 29 : 8 }));
      group.appendChild(svgEl('text', { x: 16, y: 23, class: 'map-node-type' }, (index + 1) + '. ' + typeLabel + (isStart ? ' · first step' : '')));
      group.appendChild(svgEl('text', { x: 16, y: 43, class: 'map-node-title' }, shorten(step.title || 'Untitled', 26)));

      const open = () => settings.onSelect && settings.onSelect(step.id);
      group.addEventListener('click', open);
      group.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open();
        }
      });
      nodeLayer.appendChild(group);
    });

    container.appendChild(svg);
  }

  YLN.flowMap = { render: render };
})();
