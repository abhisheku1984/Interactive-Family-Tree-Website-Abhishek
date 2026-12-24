/**
 * Interactive tree canvas: zoom, pan, collapse, search and highlight.
 *
 * Cards are real DOM buttons positioned over an SVG layer that draws the
 * connectors. That keeps text crisp and accessible (focusable, screen-reader
 * friendly) while the SVG handles the geometry.
 */
import { h, s, avatar, icon, lifeSpan, displayName } from '../ui.js';
import { layoutTree, descendantsFrom, METRICS } from './layout.js';

const MIN_SCALE = 0.22;
const MAX_SCALE = 1.9;

export function createTreeView(mount, { data, onSelect = () => {}, onReorder = null }) {
  const state = {
    nodes: data.nodes,
    edges: data.edges,
    collapsed: new Set(),
    hiddenGenerations: new Set(),
    searchTerm: '',
    transform: { x: 0, y: 0, scale: 1 },
    layout: null,
    selectedId: null,
    arranging: false,
  };

  const viewport = h('div', { class: 'tree-viewport', role: 'application', 'aria-label': 'Interactive family tree. Drag to pan, scroll to zoom.' });
  const canvas = h('div', { class: 'tree-canvas' });
  const svg = s('svg', { class: 'tree-links', 'aria-hidden': 'true' });
  const nodeLayer = h('div', { class: 'tree-node-layer' });
  const genRail = h('div', { class: 'gen-rail' });
  const hint = h('div', { class: 'tree-hint' }, 'Drag to pan · Scroll to zoom');

  canvas.append(svg, nodeLayer);
  viewport.append(canvas, genRail, hint);
  mount.replaceChildren(viewport);

  let nodeEls = new Map();
  let linkEls = [];
  let firstRender = true;

  function visibleGraph() {
    const hidden = new Set();
    for (const id of state.collapsed) {
      for (const descendant of descendantsFrom(state.edges, id)) hidden.add(descendant);
    }
    for (const node of state.nodes) {
      if (state.hiddenGenerations.has(node.generation)) hidden.add(node.personId);
    }
    // Never hide a collapsed node itself.
    for (const id of state.collapsed) hidden.delete(id);

    const nodes = state.nodes.filter((node) => !hidden.has(node.personId));
    const ids = new Set(nodes.map((node) => node.personId));
    const edges = state.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to));
    return { nodes, edges };
  }

  function build() {
    const { nodes, edges } = visibleGraph();
    const layout = layoutTree({ nodes, edges });
    state.layout = layout;

    // Size the canvas explicitly so the pan/zoom surface matches the content
    // and absolutely positioned children resolve against it consistently.
    const width = Math.max(layout.width, 100);
    const height = Math.max(layout.height, 100);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.replaceChildren();
    nodeLayer.replaceChildren();
    nodeEls = new Map();
    linkEls = [];

    for (const link of layout.links) {
      if (link.type === 'marriage-ring') {
        const ring = s('circle', { class: 'marriage-ring', cx: link.x, cy: link.y, r: 4 });
        svg.append(ring);
        linkEls.push({ el: ring, ids: link.ids });
        continue;
      }
      const classNames = ['link-parent'];
      if (link.type === 'spouse') classNames[0] = 'link-spouse';
      const path = s('path', { class: classNames.join(' '), d: link.d });
      svg.append(path);
      linkEls.push({ el: path, ids: link.ids });
    }

    const matchedIds = state.searchTerm ? matchingIds(state.searchTerm) : null;

    for (const node of layout.nodes) {
      const card = buildCard(node, matchedIds);
      card.style.left = `${node.x}px`;
      card.style.top = `${node.y}px`;
      card.style.width = `${node.width}px`;
      card.style.height = `${node.height}px`;
      nodeLayer.append(card);
      nodeEls.set(node.personId, card);
    }

    // Generation rail labels positioned against the untransformed canvas.
    genRail.replaceChildren();
    for (const row of layout.generations) {
      const label = h('div', { class: 'gen-label', style: { marginTop: row.y ? `${Math.max(0, row.y - 44)}px` : '0' } }, `Generation ${row.generation + 1}`);
      genRail.append(label);
    }

    if (firstRender) {
      fit();
      firstRender = false;
    } else {
      applyTransform();
    }
  }

  function buildCard(node, matchedIds) {
    const classes = ['tree-node'];
    if (node.placeholder) classes.push('tree-node--placeholder');
    if (node.isDeceased || node.isLiving === false) classes.push('tree-node--deceased');
    if (state.selectedId === node.personId) classes.push('is-match');

    const metaParts = [];
    const span = lifeSpan(node);
    if (span) metaParts.push(span);
    if (node.profession) metaParts.push(node.profession);
    if (!metaParts.length && node.ancestralVillage) metaParts.push(node.ancestralVillage);

    const descendants = descendantsFrom(state.edges, node.personId);
    const isCollapsed = state.collapsed.has(node.personId);
    const hasChildren = node.hasChildren && descendants.size > 0;

    const card = h(
      'button',
      {
        class: classes,
        type: 'button',
        dataset: { personId: node.personId },
        'aria-label': `${displayName(node)}${span ? `, ${span}` : ''}. Open profile.`,
        onclick: (event) => {
          if (event.target.closest('.tree-node__toggle')) return;
          select(node.personId);
        },
        onmouseenter: () => highlight(node.personId),
        onmouseleave: () => clearHighlight(),
        onfocus: () => highlight(node.personId),
        onblur: () => clearHighlight(),
      },
      h(
        'div',
        { class: 'tree-node__top' },
        avatar(node, { size: 'sm', muted: Boolean(node.placeholder || node.isLiving === false) }),
        h('div', { style: { minWidth: '0' } }, h('div', { class: 'tree-node__name' }, displayName(node) || 'Unknown')),
      ),
      metaParts.length ? h('div', { class: 'tree-node__meta' }, metaParts.join(' · ')) : null,
      hasChildren
        ? h(
            'button',
            {
              class: 'tree-node__toggle',
              type: 'button',
              'aria-label': isCollapsed ? `Expand descendants of ${displayName(node)}` : `Collapse descendants of ${displayName(node)}`,
              'aria-expanded': String(!isCollapsed),
              onclick: (event) => {
                event.stopPropagation();
                toggleCollapse(node.personId);
              },
            },
            isCollapsed ? '+' : '−',
          )
        : null,
      isCollapsed && descendants.size ? h('span', { class: 'tree-node__count' }, `${descendants.size} hidden`) : null,
    );

    if (matchedIds) {
      if (matchedIds.has(node.personId)) card.classList.add('is-match');
      else card.classList.add('is-dimmed');
    }
    return card;
  }

  // ---- transform ---------------------------------------------------------
  function applyTransform() {
    const { x, y, scale } = state.transform;
    canvas.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  }

  function clampScale(scale) {
    return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
  }

  function zoomAt(factor, originX, originY) {
    const rect = viewport.getBoundingClientRect();
    const px = originX ?? rect.width / 2;
    const py = originY ?? rect.height / 2;
    const { x, y, scale } = state.transform;
    const next = clampScale(scale * factor);
    const ratio = next / scale;
    state.transform = {
      scale: next,
      x: px - (px - x) * ratio,
      y: py - (py - y) * ratio,
    };
    applyTransform();
  }

  function fit() {
    if (!state.layout) return;
    const rect = viewport.getBoundingClientRect();
    const width = Math.max(state.layout.width, 1);
    const height = Math.max(state.layout.height, 1);
    const scale = clampScale(Math.min((rect.width - 24) / width, (rect.height - 24) / height, 1.1));
    state.transform = {
      scale,
      x: (rect.width - width * scale) / 2,
      y: Math.max(8, (rect.height - height * scale) / 2),
    };
    applyTransform();
  }

  function focusPerson(personId, { zoom = null } = {}) {
    const layoutNode = state.layout?.nodes.find((node) => node.personId === personId);
    if (!layoutNode) return false;
    const rect = viewport.getBoundingClientRect();
    const scale = clampScale(zoom ?? Math.max(state.transform.scale, 0.85));
    state.transform = {
      scale,
      x: rect.width / 2 - (layoutNode.x + layoutNode.width / 2) * scale,
      y: rect.height / 2 - (layoutNode.y + layoutNode.height / 2) * scale,
    };
    applyTransform();

    const el = nodeEls.get(personId);
    if (el) {
      el.classList.add('is-match');
      el.focus({ preventScroll: true });
      setTimeout(() => el.classList.remove('is-match'), 1800);
    }
    return true;
  }

  // ---- highlight ---------------------------------------------------------
  function relatedIds(personId) {
    const related = new Set([personId]);
    for (const edge of state.edges) {
      if (edge.from === personId) related.add(edge.to);
      if (edge.to === personId) related.add(edge.from);
    }
    return related;
  }

  function highlight(personId) {
    const related = relatedIds(personId);
    for (const { el, ids } of linkEls) {
      const isRelated = ids.some((id) => related.has(id));
      el.classList.toggle(el.classList.contains('link-spouse') ? 'link-spouse--highlight' : 'link-parent--highlight', isRelated);
    }
  }

  function clearHighlight() {
    for (const { el } of linkEls) {
      el.classList.remove('link-parent--highlight', 'link-spouse--highlight');
    }
  }

  // ---- interaction -------------------------------------------------------
  function select(personId) {
    state.selectedId = personId;
    for (const [id, el] of nodeEls) el.classList.toggle('is-match', id === personId);
    onSelect(personId);
  }

  function toggleCollapse(personId) {
    if (state.collapsed.has(personId)) state.collapsed.delete(personId);
    else state.collapsed.add(personId);
    build();
  }

  function matchingIds(term) {
    const needle = term.trim().toLowerCase();
    const ids = new Set();
    if (!needle) return ids;
    for (const node of state.nodes) {
      const haystack = [node.fullName, node.nickname, node.profession, node.ancestralVillage, node.birthplace]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (haystack.includes(needle)) ids.add(node.personId);
    }
    return ids;
  }

  function search(term) {
    state.searchTerm = term;
    const matches = matchingIds(term);
    for (const [id, el] of nodeEls) {
      const isMatch = matches.has(id);
      el.classList.toggle('is-match', isMatch);
      el.classList.toggle('is-dimmed', Boolean(term) && !isMatch);
    }
    if (term && matches.size) {
      const first = [...matches][0];
      focusPerson(first);
    }
    return matches.size;
  }

  /**
   * Arrange mode: drag a box sideways to change its place in its generation.
   *
   * Only left-to-right order changes. Which generation a person belongs to comes
   * from their parents, so dragging a box up or down would silently rewrite the
   * family — that stays a matter for the update form.
   */
  const arrange = { drag: null };

  /** The boxes sharing a generation with this person, left to right as drawn. */
  function rowFor(personId) {
    const nodes = state.layout?.nodes || [];
    const target = nodes.find((node) => node.personId === personId);
    if (!target) return null;
    return nodes
      .filter((node) => node.generation === target.generation)
      .sort((a, b) => a.x - b.x)
      .map((node) => node.personId);
  }

  function beginArrangeDrag(event, personId) {
    const el = nodeEls.get(personId);
    const row = rowFor(personId);
    if (!el || !row) return;
    arrange.drag = {
      pointerId: event.pointerId,
      personId,
      startX: event.clientX,
      scale: state.transform.scale || 1,
      row,
      originLeft: Number.parseFloat(el.style.left) || 0,
      moved: false,
    };
    el.classList.add('is-dragging');
    el.setPointerCapture?.(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
  }

  function moveArrangeDrag(event) {
    const drag = arrange.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const el = nodeEls.get(drag.personId);
    if (!el) return;
    const dx = (event.clientX - drag.startX) / drag.scale;
    if (Math.abs(dx) > 3) drag.moved = true;
    el.style.left = `${drag.originLeft + dx}px`;
    event.preventDefault();
    event.stopPropagation();
  }

  function endArrangeDrag(event) {
    const drag = arrange.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    arrange.drag = null;

    const el = nodeEls.get(drag.personId);
    el?.classList.remove('is-dragging');
    if (!el) return;

    if (!drag.moved) {
      el.style.left = `${drag.originLeft}px`;
      return;
    }

    // Where does the dragged box now sit among the boxes of its own row?
    const centre = (Number.parseFloat(el.style.left) || 0) + (Number.parseFloat(el.style.width) || 0) / 2;
    const positions = drag.row
      .filter((id) => id !== drag.personId)
      .map((id) => {
        const node = state.layout.nodes.find((entry) => entry.personId === id);
        return { id, x: node ? node.x + node.width / 2 : 0 };
      })
      .sort((a, b) => a.x - b.x);

    let index = positions.findIndex((entry) => centre < entry.x);
    if (index === -1) index = positions.length;
    onReorder?.({ personId: drag.personId, targetIndex: index });
  }

  // Pointer drag + pinch zoom.
  const pointers = new Map();
  let dragStart = null;
  let pinchStart = null;

  viewport.addEventListener('pointerdown', (event) => {
    if (event.target.closest('.tree-node__toggle')) return;
    if (state.arranging && event.target.closest('.tree-node')) {
      const card = event.target.closest('.tree-node');
      beginArrangeDrag(event, card.dataset.personId);
      return;
    }
    if (state.arranging) return; // no panning while arranging: every drag moves a box
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    viewport.setPointerCapture(event.pointerId);

    if (pointers.size === 1) {
      dragStart = { x: event.clientX, y: event.clientY, tx: state.transform.x, ty: state.transform.y, moved: false };
      viewport.classList.add('is-panning');
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchStart = {
        distance: Math.hypot(a.x - b.x, a.y - b.y),
        scale: state.transform.scale,
        centre: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
    }
  });

  viewport.addEventListener('pointermove', (event) => {
    if (arrange.drag) {
      moveArrangeDrag(event);
      return;
    }
    if (state.arranging) return;
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.size === 2 && pinchStart) {
      const [a, b] = [...pointers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const rect = viewport.getBoundingClientRect();
      const factor = distance / (pinchStart.distance || 1);
      const next = clampScale(pinchStart.scale * factor);
      const ratio = next / state.transform.scale;
      const px = pinchStart.centre.x - rect.left;
      const py = pinchStart.centre.y - rect.top;
      state.transform = {
        scale: next,
        x: px - (px - state.transform.x) * ratio,
        y: py - (py - state.transform.y) * ratio,
      };
      applyTransform();
      return;
    }

    if (!dragStart) return;
    const dx = event.clientX - dragStart.x;
    const dy = event.clientY - dragStart.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) dragStart.moved = true;
    state.transform.x = dragStart.tx + dx;
    state.transform.y = dragStart.ty + dy;
    applyTransform();
  });

  const endPointer = (event) => {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinchStart = null;
    if (pointers.size === 0) {
      viewport.classList.remove('is-panning');
      dragStart = null;
    }
  };
  viewport.addEventListener('pointerup', (event) => {
    if (arrange.drag) {
      endArrangeDrag(event);
      return;
    }
    endPointer(event);
  });
  viewport.addEventListener('pointercancel', (event) => {
    if (arrange.drag) {
      const el = nodeEls.get(arrange.drag.personId);
      if (el) el.style.left = `${arrange.drag.originLeft}px`;
      el?.classList.remove('is-dragging');
      arrange.drag = null;
      return;
    }
    endPointer(event);
  });

  viewport.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey && !event.metaKey && Math.abs(event.deltaY) < 1) return;
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      zoomAt(factor, event.clientX - rect.left, event.clientY - rect.top);
    },
    { passive: false },
  );

  viewport.addEventListener('dblclick', (event) => {
    if (event.target.closest('.tree-node')) return;
    zoomAt(1.25, event.clientX - viewport.getBoundingClientRect().left, event.clientY - viewport.getBoundingClientRect().top);
  });

  viewport.addEventListener('keydown', (event) => {
    if (event.target.closest('.tree-node')) return;
    const step = 40;
    if (event.key === 'ArrowLeft') state.transform.x -= step;
    else if (event.key === 'ArrowRight') state.transform.x += step;
    else if (event.key === 'ArrowUp') state.transform.y -= step;
    else if (event.key === 'ArrowDown') state.transform.y += step;
    else if (event.key === '+' || event.key === '=') return zoomAt(1.15);
    else if (event.key === '-') return zoomAt(1 / 1.15);
    else return;
    event.preventDefault();
    applyTransform();
  });
  viewport.tabIndex = 0;

  build();

  window.addEventListener('resize', () => applyTransform());

  return {
    fit,
    zoomIn: () => zoomAt(1.2),
    zoomOut: () => zoomAt(1 / 1.2),
    focusPerson,
    search,
    toggleCollapse,
    setGenerationVisible(generation, visible) {
      if (visible) state.hiddenGenerations.delete(generation);
      else state.hiddenGenerations.add(generation);
      build();
    },
    expandAll() {
      state.collapsed.clear();
      state.hiddenGenerations.clear();
      build();
      fit();
    },
    select,
    /** Which box is currently highlighted, if any. */
    selectedId: () => state.selectedId,
    /** Turn Arrange mode on: boxes can be dragged sideways in their row. */
    setArrangeMode(enabled) {
      state.arranging = Boolean(enabled);
      viewport.classList.toggle('is-arranging', state.arranging);
      viewport.setAttribute(
        'aria-label',
        state.arranging
          ? 'Arranging the family tree. Drag a box left or right; the order is saved automatically.'
          : 'Interactive family tree. Drag to pan, scroll to zoom.',
      );
      hint.textContent = state.arranging ? 'Drag a box left or right to move it' : 'Drag to pan · Scroll to zoom';
      if (state.arranging) return;
      for (const el of nodeEls.values()) el.classList.remove('is-dragging');
    },
    /** ids of each generation row, in the order they are drawn. */
    rows() {
      const byGeneration = new Map();
      for (const node of state.layout?.nodes || []) {
        if (!byGeneration.has(node.generation)) byGeneration.set(node.generation, []);
        byGeneration.get(node.generation).push(node);
      }
      return [...byGeneration.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([generation, nodes]) => ({
          generation,
          memberIds: nodes.sort((a, b) => a.x - b.x).map((node) => node.personId),
        }));
    },
    /** Apply a new arrangement locally, before or after the server confirms it. */
    applyOrder(entries) {
      const byId = new Map(entries.map((entry) => [entry.personId, entry.order]));
      for (const node of state.nodes) {
        if (byId.has(node.personId)) {
          const value = byId.get(node.personId);
          node.treeOrder = value === '' || value === null || value === undefined ? null : Number(value);
        }
      }
      build();
    },
    destroy() {
      mount.replaceChildren();
    },
    metrics: METRICS,
  };
}
