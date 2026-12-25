import { api } from '../api.js';
import { rememberMeta, state } from '../state.js';
import { h, spinner, errorState, pageTitle, icon, emptyState, debounce, toast } from '../ui.js';
import { content } from '../content.js';
import { createTreeView } from '../tree/view.js';
import { personCard } from '../components/cards.js';

export async function renderTree({ main, search }) {
  pageTitle('Family tree');
  main.replaceChildren(h('div', { class: 'container' }, spinner('Drawing the family tree…')));

  let data;
  try {
    data = await api.tree();
  } catch (error) {
    main.replaceChildren(h('div', { class: 'container' }, errorState(error, () => renderTree({ main }))));
    return;
  }

  rememberMeta(data.meta);

  if (!data.nodes.length) {
    main.replaceChildren(
      h(
        'div',
        { class: 'container' },
        emptyState({
          title: 'The tree is empty',
          message: 'No family records are visible yet. If you have just added the spreadsheet, an administrator needs to verify submissions first.',
          action: h('a', { class: 'btn btn--ghost', href: '/update' }, 'Add a family member'),
        }),
      ),
    );
    return;
  }

  const mount = h('div', {});
  const status = h('span', { class: 'muted small' }, `${data.stats.people} people · ${data.stats.generations} generations`);
  const searchResult = h('span', { class: 'muted small', 'aria-live': 'polite' }, '');

  const searchInput = h('input', { class: 'input', type: 'search', placeholder: 'Find someone in the tree…', 'aria-label': 'Search the family tree' });

  const generationMenu = h(
    'details',
    { style: { position: 'relative' } },
    h('summary', { class: 'btn btn--ghost btn--small', style: { listStyle: 'none', cursor: 'pointer' } }, 'Generations'),
    h(
      'div',
      { class: 'card', style: { position: 'absolute', right: '0', top: 'calc(100% + 8px)', zIndex: '40', minWidth: '190px', padding: '12px' } },
      h('div', { class: 'tiny muted', style: { marginBottom: '8px' } }, 'Show generations'),
      data.generations.map((row) =>
        h(
          'label',
          { class: 'tiny', style: { display: 'flex', gap: '8px', alignItems: 'center', padding: '3px 0' } },
          h('input', { type: 'checkbox', checked: true, dataset: { generation: String(row.generation) }, onchange: (event) => view?.setGenerationVisible(row.generation, event.target.checked) }),
          `Generation ${row.generation + 1} (${row.count})`,
        ),
      ),
    ),
  );

  // ---- arrange mode -------------------------------------------------------
  // Dragging a box sideways is only about presentation: which generation someone
  // belongs to comes from their parents. Administrators only, because it changes
  // what every visitor sees.
  const arrangeNote = h('span', { class: 'tree-arrange__note small', 'aria-live': 'polite' }, '');
  let arranging = false;

  const arrangeToggle = h(
    'button',
    {
      class: 'btn btn--ghost btn--small',
      type: 'button',
      'aria-pressed': 'false',
      onclick: () => setArranging(!arranging),
    },
    icon('edit', { size: 15 }),
    'Arrange boxes',
  );
  const arrangeNudge = h(
    'div',
    { class: 'tree-arrange__nudge', hidden: true },
    h('button', { class: 'btn btn--ghost btn--small', type: 'button', title: 'Move the selected box left', onclick: () => nudge(-1) }, '← Left'),
    h('button', { class: 'btn btn--ghost btn--small', type: 'button', title: 'Move the selected box right', onclick: () => nudge(1) }, 'Right →'),
    h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: () => resetOrder() }, 'Reset arrangement'),
  );
  const arrangeControls =
    state.tier === 'admin'
      ? h('div', { class: 'tree-arrange', style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, arrangeToggle, arrangeNudge, arrangeNote)
      : null;

  function setArranging(next) {
    arranging = Boolean(next);
    arrangeToggle.classList.toggle('btn--gold', arranging);
    arrangeToggle.setAttribute('aria-pressed', String(arranging));
    arrangeToggle.lastChild.textContent = arranging ? 'Done arranging' : 'Arrange boxes';
    arrangeNudge.hidden = !arranging;
    arrangeNote.textContent = arranging
      ? 'Drag a box left or right, or select it and use Left/Right. Saved as you go.'
      : '';
    view?.setArrangeMode(arranging);
    if (arranging) view?.fit();
  }

  /** Persist a full row, spacing the positions out so later inserts fit between. */
  async function saveRow(personId, orderedIds) {
    const entries = orderedIds.map((id, index) => ({ personId: id, order: index * 10 }));
    view?.applyOrder(entries);
    try {
      await api.adminTreeOrder(entries);
      arrangeNote.textContent = 'Arrangement saved.';
    } catch (error) {
      arrangeNote.textContent = `Could not save the arrangement: ${error.message}`;
      toast(error.message, { type: 'error' });
    }
  }

  function rowOf(personId) {
    const rows = view?.rows() || [];
    return rows.find((row) => row.memberIds.includes(personId))?.memberIds || null;
  }

  function reorderTo(personId, targetIndex) {
    if (!arranging) return;
    const row = rowOf(personId);
    if (!row) return;
    const from = row.indexOf(personId);
    const to = Math.max(0, Math.min(row.length - 1, targetIndex));
    if (from === to) return;
    const next = [...row];
    next.splice(to, 0, next.splice(from, 1)[0]);
    void saveRow(personId, next);
  }

  function nudge(direction) {
    const selected = view?.selectedId?.();
    if (!selected) {
      arrangeNote.textContent = 'Select a box first, then move it.';
      return;
    }
    const row = rowOf(selected);
    if (!row) return;
    reorderTo(selected, row.indexOf(selected) + direction);
  }

  async function resetOrder() {
    const rows = view?.rows() || [];
    const entries = rows.flatMap((row) => row.memberIds.map((id) => ({ personId: id, order: '' })));
    view?.applyOrder(entries.map((entry) => ({ ...entry, order: null })));
    try {
      await api.adminTreeOrder(entries);
      arrangeNote.textContent = 'Arrangement cleared — the tree orders itself again.';
    } catch (error) {
      arrangeNote.textContent = `Could not reset: ${error.message}`;
    }
  }

  const toolbar = h(
    'div',
    { class: 'tree-toolbar' },
    h('div', { class: 'search-field' }, icon('search', { size: 16 }), searchInput),
    searchResult,
    h('div', { class: 'tree-toolbar__spacer' }),
    h(
      'div',
      { class: 'tree-toolbar__group' },
      h('button', { class: 'btn btn--ghost btn--small', 'aria-label': 'Zoom in', onclick: () => view?.zoomIn() }, icon('zoomIn', { size: 15 })),
      h('button', { class: 'btn btn--ghost btn--small', 'aria-label': 'Zoom out', onclick: () => view?.zoomOut() }, icon('zoomOut', { size: 15 })),
      h('button', { class: 'btn btn--ghost btn--small', onclick: () => view?.fit() }, icon('fit', { size: 15 }), 'Fit'),
      h('button', { class: 'btn btn--ghost btn--small', onclick: () => view?.expandAll() }, 'Expand all'),
      arrangeControls,
      generationMenu,
    ),
  );

  const legend = h(
    'div',
    { class: 'legend' },
    h('span', { class: 'legend__item' }, h('span', { class: 'legend__swatch' }), 'Parent & child'),
    h('span', { class: 'legend__item' }, h('span', { class: 'legend__swatch legend__swatch--gold' }), 'Marriage'),
    h('span', { class: 'legend__item' }, h('span', { class: 'legend__swatch legend__swatch--dashed' }), 'Unknown / incomplete'),
    h('span', { class: 'legend__item' }, `${status.textContent}`),
  );

  // People who exist but are marked family-only are invisible here until the
  // access code is entered. Without this line the tree simply looks like those
  // relatives were never added, which reads as lost data.
  const hiddenCount = Number(data.stats?.hidden ?? 0);
  const familyOnlyNote =
    hiddenCount > 0 && state.tier !== 'admin'
      ? h(
          'div',
          { class: 'callout', role: 'status', style: { display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', margin: '14px 0 0' } },
          h(
            'div',
            { style: { flex: '1 1 260px' } },
            h('strong', {}, `${hiddenCount} ${hiddenCount === 1 ? 'relative is' : 'relatives are'} family-only.`),
            ' ',
            `${hiddenCount === 1 ? 'That record is' : 'Those records are'} in the archive but hidden from visitors — enter the family access code to show ${hiddenCount === 1 ? 'it' : 'them'} in the tree.`,
          ),
          h(
            'button',
            {
              class: 'btn btn--small',
              type: 'button',
              onclick: () => document.dispatchEvent(new CustomEvent('family:unlock')),
            },
            icon('lock', { size: 15 }),
            'Enter family access code',
          ),
        )
      : null;

  const unlinked = data.nodes.filter((node) => !data.edges.some((edge) => edge.from === node.personId || edge.to === node.personId));
  const linked = data.nodes.filter((node) => !unlinked.includes(node));

  const unlinkedSection = unlinked.length
    ? h(
        'div',
        { class: 'unlinked-strip' },
        h(
          'div',
          { class: 'section__head', style: { marginBottom: '4px' } },
          h('div', {}, h('div', { class: 'eyebrow' }, 'Not yet linked'), h('h3', { style: { margin: 0 } }, 'Submissions waiting for a connection')),
        ),
        h(
          'p',
          { class: 'small muted', style: { margin: 0 } },
          'These people are in the family sheet but no parent, spouse or child has been recorded for them yet, so they cannot be placed in the tree.',
        ),
        h('div', { class: 'unlinked-strip__row' }, unlinked.map((person) => personCard(person, { showGeneration: false }))),
      )
    : null;

  main.replaceChildren(
    h(
      'div',
      { class: 'container tree-page', style: { paddingTop: '28px' } },
      h(
        'div',
        { class: 'section__head', style: { marginBottom: '0' } },
        h(
          'div',
          {},
          h('div', { class: 'eyebrow' }, content('tree.eyebrow', 'Generations')),
          h('h1', { style: { fontSize: 'clamp(1.6rem, 3vw, 2.1rem)', margin: 0 } }, content('tree.title', 'Family tree')),
          h(
            'p',
            { class: 'muted small', style: { margin: '6px 0 0' } },
            content(
              'tree.hint',
              'Drag to pan, scroll to zoom, and use the search box to find someone. Dashed cards are ancestors whose names were never recorded.',
            ) +
              (state.tier === 'admin'
                ? ' “Arrange boxes” lets you set the left-to-right order.'
                : ''),
          ),
        ),
      ),
      data.warning ? h('div', { class: 'callout callout--warn' }, h('div', {}, h('strong', {}, 'Showing older data. '), data.warning.message)) : null,
      familyOnlyNote,
      toolbar,
      mount,
      legend,
      unlinkedSection,
    ),
  );

  const view = createTreeView(mount, {
    data: { nodes: linked.length ? linked : data.nodes, edges: data.edges },
    onSelect: (personId) => {
      // While arranging, a click selects the box instead of leaving the page.
      if (!arranging) window.location.href = `/person/${encodeURIComponent(personId)}`;
    },
    onReorder: ({ personId, targetIndex }) => reorderTo(personId, targetIndex),
  });

  const runSearch = debounce((value) => {
    const count = view.search(value);
    searchResult.textContent = value ? (count ? `${count} match${count === 1 ? '' : 'es'}` : 'No matches') : '';
  }, 220);

  searchInput.addEventListener('input', () => runSearch(searchInput.value));
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      searchInput.value = '';
      runSearch('');
    }
  });

  const focusId = search?.get('focus');
  if (focusId) {
    // Wait a frame so the viewport has its final size before centring.
    requestAnimationFrame(() => {
      if (!view.focusPerson(focusId)) {
        toast('That person is not visible in the tree right now.', { type: 'error' });
      }
    });
  }

  if (data.truncated) {
    toast('This family is larger than the tree view limit; use search to find someone specific.', { type: 'error' });
  }
}
