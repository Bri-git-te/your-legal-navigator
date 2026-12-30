/* ==========================================================================
   flow-canvas.js  –  the visual editor: a canvas where each step is a box
                      you can drag, and each path is an arrow you can draw

   What an admin can do here:
     - drag a box to move it (its position is saved with the guide)
     - drag from a dot on the right of a box to another box, to connect them
     - drag from a dot to an empty space, to create a new step there
     - click an arrow, then its red cross (or press Delete), to remove it
     - click the bin in the corner of a box to delete that step
     - drag the background to move around; scroll to move; Ctrl + scroll,
       pinch, or the zoom buttons to zoom

   This file only DRAWS the guide and reports what the admin did. Creating
   steps, undo, and the forms live in admin-editor.js.

     const canvas = YLN.flowCanvas.create(container, {
       getFlow()               the guide being edited
       getProblems()           results of the automatic checks
       getSelected()           id of the selected step ('' if none)
       onSelect(id)            a box was clicked ('' = background clicked)
       onChange(kind)          the canvas changed the guide ('move', 'connect'…)
       onDropConnection(info)  an arrow was dropped on empty space
       onDeleteStep(step)      Delete was pressed on a box
       onView(zoom)            the zoom level changed
     });

   The picture is an SVG. Positions are set with SVG attributes, never with
   inline styles, so the site's strict Content Security Policy is respected.
   ========================================================================== */
(function () {
  'use strict';

  const YLN = (window.YLN = window.YLN || {});
  const engine = YLN.engine;
  const SVG = 'http://www.w3.org/2000/svg';

  /* Sizes, in canvas pixels (before zooming) */
  const NODE_WIDTH = 240;
  const TITLE_LINE = 17; // height of one line of the title
  const ROW_HEIGHT = 26; // height of one "port" row (an option, a rule…)
  const ROWS_PADDING = 8;
  const IN_Y = 24; // arrows arrive on the left edge, this far down the box
  const GRID = 10; // boxes snap to a 10px grid
  const GAP_X = 110; // tidy layout: space between columns
  const GAP_Y = 28; // tidy layout: space between boxes in a column
  const MIN_ZOOM = 0.25;
  const MAX_ZOOM = 1.6;

  /* ---------- small helpers ---------- */

  function svgEl(tag, attrs, text) {
    const node = document.createElementNS(SVG, tag);
    Object.entries(attrs || {}).forEach(([name, value]) => {
      if (value !== null && value !== undefined && value !== false) node.setAttribute(name, value);
    });
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /* Measuring text, so titles can be wrapped and shortened to fit a box.
     (A hidden <canvas> is the standard way to ask the browser how wide
     some text will be.) */
  const TITLE_FONT = '600 14px "Public Sans", "Helvetica Neue", Arial, sans-serif';
  const LABEL_FONT = '400 12.5px "Public Sans", "Helvetica Neue", Arial, sans-serif';
  const TEXT_WIDTH = NODE_WIDTH - 28; // room for a title inside a box
  const LABEL_WIDTH = NODE_WIDTH - 40; // room for a path label, beside its dot
  const ruler = document.createElement('canvas').getContext('2d');
  const widths = new Map(); // remembered measurements

  function textWidth(text, font) {
    const key = font + '|' + text;
    if (!widths.has(key)) {
      ruler.font = font;
      widths.set(key, ruler.measureText(text).width);
    }
    return widths.get(key);
  }

  /* Cut text short, ending in "…", so it is no wider than maxWidth. */
  function fitText(text, maxWidth, font) {
    let value = String(text || '');
    if (textWidth(value, font) <= maxWidth) return value;
    while (value.length > 1 && textWidth(value + '…', font) > maxWidth) value = value.slice(0, -1);
    return value.trimEnd() + '…';
  }

  function snap(value) {
    return Math.round(value / GRID) * GRID;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  /* Split a title into at most two lines that fit inside a box. */
  function titleLines(title) {
    const words = String(title || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return ['Untitled step'];
    const lines = [''];
    words.forEach((word) => {
      const current = lines[lines.length - 1];
      if (!current) lines[lines.length - 1] = word;
      else if (lines.length < 2 && textWidth(current + ' ' + word, TITLE_FONT) > TEXT_WIDTH) lines.push(word);
      else lines[lines.length - 1] = current + ' ' + word;
    });
    return lines.map((line) => fitText(line, TEXT_WIDTH, TITLE_FONT));
  }

  /* ---------- measuring boxes ---------- */

  function headHeight(step) {
    return 34 + titleLines(step.title).length * TITLE_LINE;
  }

  function nodeHeight(step) {
    const rows = engine.ports(step).length;
    return headHeight(step) + (rows ? rows * ROW_HEIGHT + ROWS_PADDING : 6);
  }

  /* Where the dot for port number "index" is. */
  function portPoint(step, index) {
    return { x: step.pos.x + NODE_WIDTH, y: step.pos.y + headHeight(step) + index * ROW_HEIGHT + ROW_HEIGHT / 2 };
  }

  /* Where arrows arrive on a box. */
  function inPoint(step) {
    return { x: step.pos.x, y: step.pos.y + IN_Y };
  }

  /* The curve between two points, plus its middle (for the delete button). */
  function curve(from, to) {
    const reach = to.x >= from.x ? Math.max(50, (to.x - from.x) / 2) : Math.max(110, (from.x - to.x) / 3);
    const c1 = { x: from.x + reach, y: from.y };
    const c2 = { x: to.x - reach, y: to.y };
    return {
      d: 'M' + from.x + ' ' + from.y + ' C' + c1.x + ' ' + c1.y + ' ' + c2.x + ' ' + c2.y + ' ' + to.x + ' ' + to.y,
      middle: { x: (from.x + 3 * c1.x + 3 * c2.x + to.x) / 8, y: (from.y + 3 * c1.y + 3 * c2.y + to.y) / 8 },
    };
  }

  /* ---------- automatic layout ("Tidy") ---------- */

  /* Work out a neat position for every step: the first step on the left,
     the steps it leads to in the next column, and so on. Steps that nothing
     leads to are lined up underneath. Returns { stepId: { x, y } }. */
  function autoLayout(flow) {
    const column = {}; // stepId -> which column it goes in
    const columns = []; // column number -> [stepId]
    const parents = {}; // stepId -> [{ id, port }] the arrows arriving at it
    const start = engine.findStep(flow, flow.start) || flow.steps[0];

    /* 1. Walk along every path from the first step, noting the arrows that
          move the visitor forwards. Arrows that loop back to a step we are
          still "inside" are left out, otherwise the columns would never end. */
    const state = {}; // 1 = being walked right now, 2 = finished
    const forward = {}; // stepId -> [{ to, port }]
    const finished = []; // steps in the order their paths were finished
    const walk = (id) => {
      state[id] = 1;
      forward[id] = [];
      engine.ports(engine.findStep(flow, id)).forEach((port, index) => {
        const target = port.owner[port.property];
        if (!target || !engine.findStep(flow, target) || state[target] === 1) return;
        forward[id].push({ to: target, port: index });
        if (!state[target]) walk(target);
      });
      state[id] = 2;
      finished.push(id);
    };
    if (start) walk(start.id);

    /* 2. Put each step one column to the right of the LAST step that leads
          to it, so arrows always point rightwards. */
    finished.reverse().forEach((id) => {
      column[id] = column[id] || 0;
      (columns[column[id]] = columns[column[id]] || []).push(id);
      forward[id].forEach((arrow) => {
        column[arrow.to] = Math.max(column[arrow.to] || 0, column[id] + 1);
        (parents[arrow.to] = parents[arrow.to] || []).push({ id: id, port: arrow.port });
      });
    });

    const position = {};
    let bottom = 0;
    columns.forEach((ids, columnIndex) => {
      /* Try to put each box level with the dot that leads to it. */
      const items = ids.map((id, order) => {
        const heights = (parents[id] || [])
          .filter((parent) => position[parent.id])
          .map((parent) => {
            const step = engine.findStep(flow, parent.id);
            return position[parent.id].y + headHeight(step) + parent.port * ROW_HEIGHT + ROW_HEIGHT / 2 - IN_Y;
          });
        return { id: id, order: order, wanted: heights.length ? Math.min.apply(null, heights) : null };
      });
      items.sort((a, b) => (a.wanted === null || b.wanted === null ? a.order - b.order : a.wanted - b.wanted || a.order - b.order));
      let cursor = 40;
      items.forEach((item) => {
        const y = snap(Math.max(cursor, item.wanted === null ? cursor : item.wanted));
        position[item.id] = { x: 40 + columnIndex * (NODE_WIDTH + GAP_X), y: y };
        cursor = y + nodeHeight(engine.findStep(flow, item.id)) + GAP_Y;
        bottom = Math.max(bottom, cursor);
      });
    });

    /* Steps nothing leads to: rows of four underneath. */
    let x = 40;
    let y = snap(bottom + 50);
    let rowHeight = 0;
    flow.steps
      .filter((step) => !position[step.id])
      .forEach((step, index) => {
        if (index && index % 4 === 0) {
          x = 40;
          y += rowHeight + GAP_Y;
          rowHeight = 0;
        }
        position[step.id] = { x: x, y: y };
        x += NODE_WIDTH + 40;
        rowHeight = Math.max(rowHeight, nodeHeight(step));
      });
    return position;
  }

  /* The area covered by all positioned boxes. */
  function bounds(flow) {
    const placed = flow.steps.filter((step) => step.pos);
    if (!placed.length) return { x: 0, y: 0, width: 0, height: 0 };
    const left = Math.min.apply(null, placed.map((step) => step.pos.x));
    const top = Math.min.apply(null, placed.map((step) => step.pos.y));
    const right = Math.max.apply(null, placed.map((step) => step.pos.x + NODE_WIDTH));
    const bottom = Math.max.apply(null, placed.map((step) => step.pos.y + nodeHeight(step)));
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  /* Nudge a position downwards until the box there would not sit on top of another. */
  function freeSpot(flow, x, y, exceptId) {
    let spot = { x: snap(x), y: snap(y) };
    for (let tries = 0; tries < 200; tries += 1) {
      const clash = flow.steps.some(
        (step) =>
          step.pos &&
          step.id !== exceptId &&
          spot.x < step.pos.x + NODE_WIDTH + 20 &&
          spot.x + NODE_WIDTH + 20 > step.pos.x &&
          spot.y < step.pos.y + nodeHeight(step) + 20 &&
          spot.y + 90 > step.pos.y
      );
      if (!clash) break;
      spot = { x: spot.x, y: spot.y + 40 };
    }
    return spot;
  }

  /* Give a position to any step that does not have one yet (for example a
     guide made before the canvas existed, or a step added in the list view). */
  function ensurePositions(flow) {
    const missing = flow.steps.filter((step) => !step.pos);
    if (!missing.length) return;
    if (missing.length === flow.steps.length) {
      const layout = autoLayout(flow);
      flow.steps.forEach((step) => (step.pos = layout[step.id]));
      return;
    }
    missing.forEach((step) => {
      /* Next to a step that leads here, if there is one… */
      let spot = null;
      flow.steps.forEach((other) => {
        if (spot || !other.pos) return;
        engine.ports(other).forEach((port, index) => {
          if (!spot && port.owner[port.property] === step.id) {
            const dot = portPoint(other, index);
            spot = { x: dot.x + GAP_X, y: dot.y - IN_Y };
          }
        });
      });
      /* …otherwise underneath everything else. */
      if (!spot) {
        const area = bounds(flow);
        spot = { x: area.x, y: area.y + area.height + 40 };
      }
      step.pos = freeSpot(flow, spot.x, spot.y, step.id);
    });
  }

  /* ---------- the canvas ---------- */

  function create(container, options) {
    let zoom = 1;
    let pan = { x: 0, y: 0 };
    let selectedEdge = null; // e.g. "stepId|2" = the arrow from port 2 of that step
    let action = null; // what the pointer is doing right now (dragging a box, drawing an arrow…)
    let viewReady = false; // has the starting view been chosen yet?
    const pointers = new Map(); // fingers / mouse currently pressed

    const flow = () => options.getFlow();

    /* Build the fixed parts of the picture once. */
    const svg = svgEl('svg', { class: 'flow-canvas', tabindex: '-1', role: 'group', 'aria-label': 'Canvas showing every step of this guide. Tab moves between steps, Enter opens one, arrow keys move it. The List view is a text alternative.' });
    const defs = svgEl('defs');
    [
      ['canvas-arrow', 'canvas-arrow-head'],
      ['canvas-arrow-active', 'canvas-arrow-head canvas-arrow-head-active'],
    ].forEach(([id, className]) => {
      const marker = svgEl('marker', { id: id, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' });
      marker.appendChild(svgEl('path', { d: 'M0 0 L10 5 L0 10 z', class: className }));
      defs.appendChild(marker);
    });
    const dots = svgEl('pattern', { id: 'canvas-dots', width: '20', height: '20', patternUnits: 'userSpaceOnUse' });
    dots.appendChild(svgEl('circle', { cx: '1', cy: '1', r: '1', class: 'canvas-dot' }));
    defs.appendChild(dots);
    svg.appendChild(defs);
    svg.appendChild(svgEl('rect', { class: 'canvas-background', width: '100%', height: '100%', fill: 'url(#canvas-dots)' }));

    const viewport = svgEl('g');
    const edgeLayer = svgEl('g');
    const nodeLayer = svgEl('g');
    const drawing = svgEl('path', { class: 'canvas-edge-line canvas-edge-drawing', 'marker-end': 'url(#canvas-arrow-active)' });
    viewport.appendChild(edgeLayer);
    viewport.appendChild(nodeLayer);
    viewport.appendChild(drawing);
    svg.appendChild(viewport);
    container.appendChild(svg);

    /* ---- view: zooming and moving around ---- */

    function applyView() {
      viewport.setAttribute('transform', 'translate(' + pan.x + ' ' + pan.y + ') scale(' + zoom + ')');
      dots.setAttribute('patternTransform', 'translate(' + pan.x + ' ' + pan.y + ') scale(' + zoom + ')');
      if (options.onView) options.onView(zoom);
    }

    /* Turn a place on the screen into a place on the canvas. */
    function toCanvas(clientX, clientY) {
      const box = svg.getBoundingClientRect();
      return { x: (clientX - box.left - pan.x) / zoom, y: (clientY - box.top - pan.y) / zoom };
    }

    /* Zoom in or out, keeping one point on the screen still (the middle by default). */
    function zoomTo(newZoom, clientX, clientY) {
      const box = svg.getBoundingClientRect();
      const x = clientX === undefined ? box.width / 2 : clientX - box.left;
      const y = clientY === undefined ? box.height / 2 : clientY - box.top;
      const next = clamp(newZoom, MIN_ZOOM, MAX_ZOOM);
      pan = { x: x - ((x - pan.x) / zoom) * next, y: y - ((y - pan.y) / zoom) * next };
      zoom = next;
      applyView();
    }

    /* Show the whole guide. smallest = the furthest it may zoom out to do so. */
    function fit(smallest) {
      const box = svg.getBoundingClientRect();
      if (!box.width || !box.height) return;
      ensurePositions(flow());
      const area = bounds(flow());
      const margin = 50;
      const best = Math.min((box.width - margin * 2) / Math.max(area.width, 1), (box.height - margin * 2) / Math.max(area.height, 1));
      zoom = clamp(best, smallest || MIN_ZOOM, 1);
      /* Centre the guide if it fits; otherwise start from its top-left corner. */
      const spareX = box.width - area.width * zoom;
      const spareY = box.height - area.height * zoom;
      pan = {
        x: (spareX > margin * 2 ? spareX / 2 : margin) - area.x * zoom,
        y: (spareY > margin * 2 ? Math.min(spareY / 2, 80) : margin) - area.y * zoom,
      };
      applyView();
    }

    /* Move the view so a step is on screen. */
    function reveal(id) {
      const step = engine.findStep(flow(), id);
      const box = svg.getBoundingClientRect();
      if (!step || !step.pos || !box.width) return;
      const left = step.pos.x * zoom + pan.x;
      const top = step.pos.y * zoom + pan.y;
      const right = left + NODE_WIDTH * zoom;
      const bottom = top + nodeHeight(step) * zoom;
      if (left >= 20 && top >= 20 && right <= box.width - 20 && bottom <= box.height - 20) return;
      pan = { x: box.width / 2 - (step.pos.x + NODE_WIDTH / 2) * zoom, y: box.height / 2 - (step.pos.y + nodeHeight(step) / 2) * zoom };
      applyView();
    }

    /* A free place near the middle of what is on screen (for new steps). */
    function centreSpot() {
      const box = svg.getBoundingClientRect();
      const middle = toCanvas(box.left + box.width / 2, box.top + box.height / 2);
      return freeSpot(flow(), middle.x - NODE_WIDTH / 2, middle.y - 60);
    }

    /* Is this place on the screen over the canvas? */
    function contains(clientX, clientY) {
      const box = svg.getBoundingClientRect();
      return clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom;
    }

    /* ---- drawing ---- */

    /* Nicer labels for Branch rules: show the option's text, not its hidden value. */
    function portLabels(step, answers) {
      const list = engine.ports(step);
      if (step.type !== 'branch') return list.map((port) => port.label || 'Untitled option');
      return list.map((port, index) => {
        if (index === step.rules.length) return 'Otherwise';
        const rule = step.rules[index];
        const answer = answers.find((item) => item.key === rule.answerKey);
        const option = answer && answer.type === 'choice' ? answer.options.find((item) => item.value === rule.value) : null;
        return (rule.answerKey || '?') + ' ' + engine.OPERATORS[rule.op] + ' ' + (option ? option.label : rule.value || '?');
      });
    }

    function drawEdges() {
      YLN.util.clear(edgeLayer);
      flow().steps.forEach((step) => {
        engine.ports(step).forEach((port, index) => {
          const target = engine.findStep(flow(), port.owner[port.property]);
          if (!target || !target.pos) return;
          const key = step.id + '|' + index;
          const end = inPoint(target);
          const line = curve(portPoint(step, index), { x: end.x - 3, y: end.y });
          const active = selectedEdge === key;
          const group = svgEl('g', { class: 'canvas-edge' + (active ? ' canvas-edge-selected' : ''), 'data-edge': key });
          group.appendChild(svgEl('path', { d: line.d, class: 'canvas-edge-hit' })); // wide and invisible: easier to click
          group.appendChild(svgEl('path', { d: line.d, class: 'canvas-edge-line', 'marker-end': 'url(#canvas-arrow' + (active ? '-active' : '') + ')' }));
          if (active) {
            const remove = svgEl('g', { class: 'canvas-edge-delete', transform: 'translate(' + line.middle.x + ' ' + line.middle.y + ')' });
            remove.appendChild(svgEl('title', {}, 'Remove this arrow'));
            remove.appendChild(svgEl('circle', { r: '11' }));
            remove.appendChild(svgEl('path', { d: 'M-4 -4 L4 4 M4 -4 L-4 4' }));
            group.appendChild(remove);
          }
          edgeLayer.appendChild(group);
        });
      });
    }

    function drawNode(step, index, answers, problems) {
      const selected = options.getSelected() === step.id;
      const head = headHeight(step);
      const height = nodeHeight(step);
      const typeLabel = engine.STEP_TYPES[step.type].label;
      const isStart = step.id === flow().start;
      const mine = problems.filter((problem) => problem.stepId === step.id);
      const hasError = mine.some((problem) => problem.level === 'error');

      const group = svgEl('g', {
        class: 'canvas-node canvas-node-' + step.type + (selected ? ' canvas-node-selected' : ''),
        transform: 'translate(' + step.pos.x + ' ' + step.pos.y + ')',
        tabindex: '0',
        role: 'button',
        'data-step-id': step.id,
        'aria-pressed': selected ? 'true' : 'false',
        'aria-label':
          'Step ' + (index + 1) + ', ' + typeLabel + (isStart ? ', first step' : '') + ': ' + (step.title || 'Untitled') + (mine.length ? '. ' + (hasError ? 'Has a problem to fix.' : 'Has something to check.') : '') + ((step.sources || []).length ? '' : step.noSource ? '' : '. No source yet.'),
      });
      group.appendChild(svgEl('rect', { class: 'canvas-node-box', width: NODE_WIDTH, height: height, rx: '10' }));

      if (isStart) {
        group.appendChild(svgEl('rect', { class: 'canvas-start', x: '0', y: '-24', width: '84', height: '19', rx: '9.5' }));
        group.appendChild(svgEl('text', { class: 'canvas-start-text', x: '42', y: '-10.5', 'text-anchor': 'middle' }, 'FIRST STEP'));
      }

      group.appendChild(svgEl('text', { class: 'canvas-node-type', x: '14', y: '21' }, index + 1 + '. ' + typeLabel));
      if (step.type === 'outcome') group.appendChild(svgEl('text', { class: 'canvas-node-type', x: NODE_WIDTH - 40, y: '21', 'text-anchor': 'end' }, 'End'));

      /* A small bin in the corner: the quick way to delete this step.
         (The editor asks "are you sure?" before anything is removed.) */
      const bin = svgEl('g', { class: 'canvas-node-delete', transform: 'translate(' + (NODE_WIDTH - 20) + ' 18)' });
      bin.appendChild(svgEl('title', {}, 'Delete this step'));
      bin.appendChild(svgEl('circle', { class: 'canvas-node-delete-hit', r: '14' }));
      bin.appendChild(svgEl('circle', { class: 'canvas-node-delete-back', r: '11' }));
      bin.appendChild(svgEl('path', { class: 'canvas-node-delete-icon', d: 'M-5.5 -3.5H5.5M-2 -3.5V-5.5H2V-3.5M-4 -3.5L-3.4 5.5H3.4L4 -3.5M-1.3 -0.8V3M1.3 -0.8V3' }));
      group.appendChild(bin);
      titleLines(step.title).forEach((line, lineIndex) => {
        group.appendChild(svgEl('text', { class: 'canvas-node-title' + (step.title.trim() ? '' : ' canvas-node-untitled'), x: '14', y: 41 + lineIndex * TITLE_LINE }, line));
      });

      /* One row per path leaving this step, each ending in a dot to drag from. */
      const labels = portLabels(step, answers);
      if (labels.length) group.appendChild(svgEl('line', { class: 'canvas-node-rule', x1: '0', x2: NODE_WIDTH, y1: head - 4, y2: head - 4 }));
      engine.ports(step).forEach((port, portIndex) => {
        const y = head + portIndex * ROW_HEIGHT + ROW_HEIGHT / 2;
        const connected = !!engine.findStep(flow(), port.owner[port.property]);
        group.appendChild(svgEl('text', { class: 'canvas-port-label', x: '14', y: y + 4 }, fitText(labels[portIndex], LABEL_WIDTH, LABEL_FONT)));
        const dot = svgEl('g', { class: 'canvas-port' + (connected ? '' : ' canvas-port-empty'), 'data-port': portIndex, transform: 'translate(' + NODE_WIDTH + ' ' + y + ')' });
        dot.appendChild(svgEl('title', {}, connected ? 'Drag to point this path at a different step' : 'Not connected yet. Drag from here to the step that comes next.'));
        dot.appendChild(svgEl('circle', { class: 'canvas-port-hit', r: '14' }));
        dot.appendChild(svgEl('circle', { class: 'canvas-port-dot', r: '6.5' }));
        group.appendChild(dot);
      });

      /* A small tab on the top edge: how many sources back this step (admins only). */
      const sourceCount = (step.sources || []).length;
      if (sourceCount || !step.noSource) {
        const label = sourceCount ? sourceCount + (sourceCount === 1 ? ' source' : ' sources') : 'No source';
        const width = sourceCount ? 62 : 58;
        const chip = svgEl('g', { class: 'canvas-sources' + (sourceCount ? '' : ' canvas-sources-none'), transform: 'translate(' + (NODE_WIDTH - 36 - width) + ' -9)' });
        chip.appendChild(svgEl('title', {}, sourceCount ? 'Sources recorded for this step. Select the box to see them.' : 'No source recorded for this step yet. Select the box to add one.'));
        chip.appendChild(svgEl('rect', { width: width, height: '17', rx: '8.5' }));
        chip.appendChild(svgEl('text', { x: width / 2, y: '12', 'text-anchor': 'middle' }, label));
        group.appendChild(chip);
      }

      /* A warning badge if the checks found something in this step. */
      if (mine.length) {
        const flag = svgEl('g', { class: 'canvas-flag ' + (hasError ? 'canvas-flag-error' : 'canvas-flag-warning'), transform: 'translate(' + (NODE_WIDTH - 2) + ' 0)' });
        flag.appendChild(svgEl('title', {}, mine.map((problem) => problem.message).join('\n')));
        flag.appendChild(svgEl('circle', { r: '10' }));
        flag.appendChild(svgEl('text', { y: '4.5', 'text-anchor': 'middle' }, '!'));
        group.appendChild(flag);
      }
      return group;
    }

    /* Redraw everything from the guide's data. */
    function render() {
      ensurePositions(flow());
      const focused = svg.contains(document.activeElement) ? document.activeElement.getAttribute('data-step-id') : null;
      const answers = engine.answerDefinitions(flow());
      const problems = options.getProblems();

      /* Forget a selected arrow that no longer exists. */
      if (selectedEdge) {
        const [stepId, portIndex] = selectedEdge.split('|');
        const step = engine.findStep(flow(), stepId);
        const port = step && engine.ports(step)[Number(portIndex)];
        if (!port || !engine.findStep(flow(), port.owner[port.property])) selectedEdge = null;
      }

      drawEdges();
      YLN.util.clear(nodeLayer);
      const selectedId = options.getSelected();
      let selectedNode = null;
      flow().steps.forEach((step, index) => {
        const node = drawNode(step, index, answers, problems);
        if (step.id === selectedId) selectedNode = node;
        else nodeLayer.appendChild(node);
      });
      if (selectedNode) nodeLayer.appendChild(selectedNode); // drawn last = on top

      if (focused) {
        const again = nodeFor(focused);
        if (again) again.focus({ preventScroll: true });
      }
      if (!viewReady && svg.getBoundingClientRect().width) {
        viewReady = true;
        fit(0.8);
      } else applyView();
    }

    function nodeFor(id) {
      return Array.from(nodeLayer.children).find((node) => node.getAttribute('data-step-id') === id) || null;
    }

    function moveNodeTo(step, x, y) {
      step.pos = { x: x, y: y };
      const node = nodeFor(step.id);
      if (node) node.setAttribute('transform', 'translate(' + x + ' ' + y + ')');
      drawEdges();
    }

    /* ---- connecting and disconnecting ---- */

    function portOf(stepId, portIndex) {
      const step = engine.findStep(flow(), stepId);
      return step ? engine.ports(step)[portIndex] : null;
    }

    function removeSelectedEdge() {
      if (!selectedEdge) return;
      const [stepId, portIndex] = selectedEdge.split('|');
      const port = portOf(stepId, Number(portIndex));
      selectedEdge = null;
      if (port) {
        port.owner[port.property] = '';
        options.onChange('disconnect');
      }
      render();
    }

    /* Which box is under this place on the screen? */
    function stepAt(clientX, clientY) {
      const under = document.elementFromPoint(clientX, clientY);
      const node = under && under.closest ? under.closest('.canvas-node') : null;
      return node && svg.contains(node) ? node.getAttribute('data-step-id') : null;
    }

    function markTarget(id) {
      Array.from(nodeLayer.children).forEach((node) => node.classList.toggle('canvas-node-target', !!id && node.getAttribute('data-step-id') === id));
    }

    /* ---- mouse, touch and pen ---- */

    svg.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      svg.setPointerCapture(event.pointerId);

      /* A second finger: start pinching to zoom. */
      if (pointers.size === 2) {
        cancelAction();
        const [a, b] = Array.from(pointers.values());
        action = { type: 'pinch', distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: zoom };
        return;
      }
      if (action) return;

      const start = { x: event.clientX, y: event.clientY };
      const portEl = event.target.closest('.canvas-port');
      const nodeEl = event.target.closest('.canvas-node');
      const edgeEl = event.target.closest('.canvas-edge');

      if (nodeEl && event.target.closest('.canvas-node-delete')) {
        action = { type: 'delete', stepId: nodeEl.getAttribute('data-step-id'), start: start, moved: false };
      } else if (portEl && nodeEl) {
        action = { type: 'connect', stepId: nodeEl.getAttribute('data-step-id'), port: Number(portEl.getAttribute('data-port')), start: start, moved: false, target: null };
      } else if (nodeEl) {
        const step = engine.findStep(flow(), nodeEl.getAttribute('data-step-id'));
        action = { type: 'node', stepId: step.id, start: start, from: { x: step.pos.x, y: step.pos.y }, moved: false };
      } else {
        action = {
          type: 'pan',
          start: start,
          from: { x: pan.x, y: pan.y },
          moved: false,
          edge: edgeEl ? edgeEl.getAttribute('data-edge') : null,
          remove: !!event.target.closest('.canvas-edge-delete'),
        };
      }
    });

    svg.addEventListener('pointermove', (event) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (!action) return;

      if (action.type === 'pinch') {
        if (pointers.size < 2) return;
        const [a, b] = Array.from(pointers.values());
        zoomTo((action.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / action.distance, (a.x + b.x) / 2, (a.y + b.y) / 2);
        return;
      }

      const dx = event.clientX - action.start.x;
      const dy = event.clientY - action.start.y;
      if (!action.moved && Math.hypot(dx, dy) < 4) return; // ignore tiny wobbles: this may be a click
      action.moved = true;

      if (action.type === 'node') {
        svg.classList.add('flow-canvas-dragging');
        moveNodeTo(engine.findStep(flow(), action.stepId), snap(action.from.x + dx / zoom), snap(action.from.y + dy / zoom));
      } else if (action.type === 'pan') {
        svg.classList.add('flow-canvas-dragging');
        pan = { x: action.from.x + dx, y: action.from.y + dy };
        applyView();
      } else if (action.type === 'connect') {
        const step = engine.findStep(flow(), action.stepId);
        const target = stepAt(event.clientX, event.clientY);
        action.target = target && target !== action.stepId ? target : null;
        markTarget(action.target);
        const end = action.target ? inPoint(engine.findStep(flow(), action.target)) : toCanvas(event.clientX, event.clientY);
        drawing.setAttribute('d', curve(portPoint(step, action.port), end).d);
        svg.classList.add('flow-canvas-connecting');
      }
    });

    function endPointer(event, cancelled) {
      if (!pointers.has(event.pointerId)) return;
      pointers.delete(event.pointerId);
      if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
      const done = action;
      if (!done) return;
      if (done.type === 'pinch') {
        if (pointers.size < 2) action = null;
        return;
      }
      if (cancelled) return cancelAction();
      action = null;
      svg.classList.remove('flow-canvas-dragging', 'flow-canvas-connecting');

      if (done.type === 'delete') {
        /* A plain click on the bin (not a drag that happened to start there). */
        if (!done.moved) askToDelete(done.stepId);
      } else if (done.type === 'node') {
        if (done.moved) options.onChange('move');
        else {
          selectedEdge = null;
          options.onSelect(done.stepId);
        }
      } else if (done.type === 'pan') {
        if (done.moved) return;
        if (done.remove) return removeSelectedEdge();
        selectedEdge = done.edge;
        if (done.edge) render();
        else options.onSelect(''); // a click on the background: nothing selected
      } else if (done.type === 'connect') {
        drawing.removeAttribute('d');
        markTarget(null);
        const port = portOf(done.stepId, done.port);
        if (!port) return;
        if (!done.moved) {
          /* A click on a dot selects its arrow (if it has one). */
          selectedEdge = engine.findStep(flow(), port.owner[port.property]) ? done.stepId + '|' + done.port : null;
          render();
        } else if (done.target) {
          port.owner[port.property] = done.target;
          selectedEdge = null;
          options.onChange('connect');
          render();
        } else if (stepAt(event.clientX, event.clientY) !== done.stepId && contains(event.clientX, event.clientY)) {
          /* Dropped on empty space: offer to create a new step right there. */
          const point = toCanvas(event.clientX, event.clientY);
          options.onDropConnection({ port: port, position: { x: snap(point.x), y: snap(point.y - IN_Y) } });
        }
      }
    }

    /* The bin was clicked or tapped. The "are you sure?" pop-up must not open
       until the browser has completely finished with this click: on a touch
       screen the same tap would otherwise carry on into the pop-up and press
       one of its buttons. So wait for the click event (or, if the browser
       sends none, a short moment) before asking. */
    let deleteWaiting = null;
    let deleteTimer = null;
    function askToDelete(stepId) {
      deleteWaiting = stepId;
      clearTimeout(deleteTimer);
      deleteTimer = setTimeout(deleteNow, 400);
    }
    function deleteNow() {
      clearTimeout(deleteTimer);
      const step = deleteWaiting && engine.findStep(flow(), deleteWaiting);
      deleteWaiting = null;
      if (step) options.onDeleteStep(step);
    }
    svg.addEventListener('click', deleteNow);

    /* Stop whatever the pointer was doing and put things back. */
    function cancelAction() {
      if (!action) return;
      if (action.type === 'node' && action.moved) moveNodeTo(engine.findStep(flow(), action.stepId), action.from.x, action.from.y);
      if (action.type === 'pan' && action.moved) {
        pan = action.from;
        applyView();
      }
      drawing.removeAttribute('d');
      markTarget(null);
      svg.classList.remove('flow-canvas-dragging', 'flow-canvas-connecting');
      action = null;
    }

    svg.addEventListener('pointerup', (event) => endPointer(event, false));
    svg.addEventListener('pointercancel', (event) => endPointer(event, true));

    /* Scroll wheel / trackpad: scroll moves around, Ctrl + scroll (or a pinch) zooms. */
    svg.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        const scale = event.deltaMode === 1 ? 30 : 1; // some mice report "lines" instead of pixels
        if (event.ctrlKey || event.metaKey) {
          zoomTo(zoom * Math.exp(-event.deltaY * scale * 0.008), event.clientX, event.clientY);
        } else {
          const sideways = event.shiftKey && !event.deltaX;
          pan = { x: pan.x - (sideways ? event.deltaY : event.deltaX) * scale, y: pan.y - (sideways ? 0 : event.deltaY) * scale };
          applyView();
        }
      },
      { passive: false }
    );

    /* ---- keyboard ---- */

    svg.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        cancelAction();
        if (selectedEdge) {
          selectedEdge = null;
          render();
        }
        return;
      }
      const remove = event.key === 'Delete' || event.key === 'Backspace';
      if (remove && selectedEdge) {
        event.preventDefault();
        return removeSelectedEdge();
      }
      const nodeEl = event.target.closest ? event.target.closest('.canvas-node') : null;
      const step = nodeEl ? engine.findStep(flow(), nodeEl.getAttribute('data-step-id')) : null;
      if (!step) return;

      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        options.onSelect(step.id, true); // true = from the keyboard, so move focus to the form
      } else if (remove) {
        event.preventDefault();
        options.onDeleteStep(step);
      } else if (event.key.indexOf('Arrow') === 0) {
        event.preventDefault();
        const distance = event.shiftKey ? GRID * 5 : GRID;
        const dx = event.key === 'ArrowLeft' ? -distance : event.key === 'ArrowRight' ? distance : 0;
        const dy = event.key === 'ArrowUp' ? -distance : event.key === 'ArrowDown' ? distance : 0;
        moveNodeTo(step, step.pos.x + dx, step.pos.y + dy);
        reveal(step.id);
        options.onChange('nudge');
      }
    });

    /* Text is measured to make it fit. If the site's font arrives late, measure again. */
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        widths.clear();
        if (viewReady) render();
      });
    }

    return {
      render: render,
      /* Put keyboard focus on a step's box. */
      focus: (id) => {
        const node = nodeFor(id);
        if (node) node.focus({ preventScroll: true });
      },
      fit: () => fit(),
      reveal: reveal,
      zoomBy: (factor) => zoomTo(zoom * factor),
      resetZoom: () => zoomTo(1),
      centreSpot: centreSpot,
      contains: contains,
      toCanvas: toCanvas,
      /* Lay every box out neatly again. */
      tidy: () => {
        const layout = autoLayout(flow());
        flow().steps.forEach((step) => (step.pos = layout[step.id]));
        render();
        fit(0.5);
      },
    };
  }

  YLN.flowCanvas = { create: create, NODE_WIDTH: NODE_WIDTH };
})();
