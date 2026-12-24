import { api } from '../api.js';
import { rememberMeta } from '../state.js';
import { h, spinner, errorState, pageTitle, icon, emptyState, debounce, toast } from '../ui.js';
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
          h('div', { class: 'eyebrow' }, 'Generations'),
          h('h1', { style: { fontSize: 'clamp(1.6rem, 3vw, 2.1rem)', margin: 0 } }, 'Family tree'),
          h(
            'p',
            { class: 'muted small', style: { margin: '6px 0 0' } },
            'Drag to pan, scroll to zoom, and use the search box to find someone. Dashed cards are ancestors whose names were never recorded.',
          ),
        ),
      ),
      data.warning ? h('div', { class: 'callout callout--warn' }, h('div', {}, h('strong', {}, 'Showing older data. '), data.warning.message)) : null,
      toolbar,
      mount,
      legend,
      unlinkedSection,
    ),
  );

  const view = createTreeView(mount, {
    data: { nodes: linked.length ? linked : data.nodes, edges: data.edges },
    onSelect: (personId) => {
      window.location.href = `/person/${encodeURIComponent(personId)}`;
    },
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
