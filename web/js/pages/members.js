import { api } from '../api.js';
import { rememberMeta } from '../state.js';
import { h, spinner, errorState, pageTitle, emptyState, icon, debounce } from '../ui.js';
import { personCard, sectionHead } from '../components/cards.js';
import { content } from '../content.js';
import { navigate } from '../router.js';

export async function renderMembers({ main, search }) {
  pageTitle('Family members');

  const params = {
    q: search.get('q') || '',
    branch: search.get('branch') || '',
    generation: search.get('generation') || '',
    sort: search.get('sort') || 'name',
    page: Number(search.get('page') || 1),
  };

  const results = h('div', {});
  const summary = h('p', { class: 'muted small', style: { margin: '0 0 16px' } }, '');
  const controls = h('div', { class: 'toolbar' });

  main.replaceChildren(
    h(
      'div',
      { class: 'container' },
      h(
        'section',
        { style: { paddingTop: '40px' } },
        sectionHead({
          eyebrow: content('members.eyebrow', 'Directory'),
          title: content('members.title', 'Family members'),
          level: 1,
          description: content(
            'members.description',
            'Search by name, village, profession or branch. Private records are hidden from visitors.',
          ),
        }),
        controls,
        summary,
        results,
      ),
    ),
  );

  results.replaceChildren(spinner('Loading family members…'));

  const updateUrl = (patch, { replace = true } = {}) => {
    const next = { ...params, ...patch };
    if (next.page === 1) delete next.page;
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(next)) {
      if (value !== '' && value !== undefined && value !== null && value !== 1) query.set(key, String(value));
    }
    const url = `/members${query.toString() ? `?${query}` : ''}`;
    window.history[replace ? 'replaceState' : 'pushState']({}, '', url);
  };

  async function load() {
    results.replaceChildren(spinner('Loading family members…'));
    try {
      const data = await api.members(params);
      rememberMeta(data.meta);
      renderControls(data);
      renderResults(data);
    } catch (error) {
      results.replaceChildren(errorState(error, load));
    }
  }

  function renderControls(data) {
    const searchInput = h('input', {
      class: 'input',
      type: 'search',
      placeholder: 'Search names, villages, professions…',
      'aria-label': 'Search family members',
      value: params.q,
    });
    searchInput.addEventListener(
      'input',
      debounce(() => {
        params.q = searchInput.value;
        params.page = 1;
        updateUrl({ q: params.q, page: 1 });
        load();
      }, 280),
    );

    const branchSelect = h(
      'select',
      { class: 'select', 'aria-label': 'Filter by branch' },
      h('option', { value: '' }, 'All branches'),
      data.filters.branches.map((branch) => h('option', { value: branch, selected: branch === params.branch ? true : null }, branch)),
    );
    branchSelect.addEventListener('change', () => {
      params.branch = branchSelect.value;
      params.page = 1;
      updateUrl({ branch: params.branch, page: 1 });
      load();
    });

    const generationSelect = h(
      'select',
      { class: 'select', 'aria-label': 'Filter by generation' },
      h('option', { value: '' }, 'All generations'),
      data.filters.generations.map((generation) => h('option', { value: String(generation), selected: String(generation) === String(params.generation) ? true : null }, `Generation ${generation + 1}`)),
    );
    generationSelect.addEventListener('change', () => {
      params.generation = generationSelect.value;
      params.page = 1;
      updateUrl({ generation: params.generation, page: 1 });
      load();
    });

    const sortSelect = h(
      'select',
      { class: 'select', 'aria-label': 'Sort members' },
      [
        ['name', 'Name (A–Z)'],
        ['generation', 'Generation'],
        ['born', 'Birth date'],
      ].map(([value, label]) => h('option', { value, selected: params.sort === value ? true : null }, label)),
    );
    sortSelect.addEventListener('change', () => {
      params.sort = sortSelect.value;
      updateUrl({ sort: params.sort });
      load();
    });

    controls.replaceChildren(
      h('div', { class: 'search-field field--grow' }, icon('search', { size: 16 }), searchInput),
      h('div', { class: 'field' }, h('label', { for: 'branch-filter' }, 'Branch'), branchSelect),
      h('div', { class: 'field' }, h('label', {}, 'Generation'), generationSelect),
      h('div', { class: 'field' }, h('label', {}, 'Sort'), sortSelect),
    );

    summary.textContent = `${data.total} ${data.total === 1 ? 'person' : 'people'} ${params.q ? `matching “${params.q}”` : 'in the archive'}`;
  }

  function renderResults(data) {
    if (!data.people.length) {
      results.replaceChildren(
        emptyState({
          title: 'No family members match',
          message: params.q ? `Nothing found for “${params.q}”. Try a shorter search, or clear the filters.` : 'There are no records in this view yet.',
          action: h(
            'button',
            {
              class: 'btn btn--ghost btn--small',
              onclick: () => {
                params.q = '';
                params.branch = '';
                params.generation = '';
                updateUrl({ q: '', branch: '', generation: '', page: 1 });
                load();
              },
            },
            'Clear filters',
          ),
        }),
      );
      return;
    }

    results.replaceChildren(
      h('div', { class: 'person-grid' }, data.people.map((person) => personCard(person))),
      data.pages > 1 ? pagination(data) : null,
    );
  }

  function pagination(data) {
    const pages = [];
    const windowSize = 2;
    for (let page = 1; page <= data.pages; page += 1) {
      if (page === 1 || page === data.pages || Math.abs(page - data.page) <= windowSize) pages.push(page);
      else if (pages[pages.length - 1] !== '…') pages.push('…');
    }

    return h(
      'nav',
      { class: 'pagination', 'aria-label': 'Pagination' },
      h(
        'button',
        {
          class: 'pagination__btn',
          disabled: data.page <= 1 ? true : null,
          onclick: () => {
            params.page = data.page - 1;
            updateUrl({ page: params.page });
            load();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          },
        },
        'Previous',
      ),
      pages.map((page) =>
        page === '…'
          ? h('span', { class: 'muted small', style: { padding: '0 4px' } }, '…')
          : h(
              'button',
              {
                class: 'pagination__btn',
                'aria-current': page === data.page ? 'true' : null,
                onclick: () => {
                  params.page = page;
                  updateUrl({ page });
                  load();
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                },
              },
              String(page),
            ),
      ),
      h(
        'button',
        {
          class: 'pagination__btn',
          disabled: data.page >= data.pages ? true : null,
          onclick: () => {
            params.page = data.page + 1;
            updateUrl({ page: params.page });
            load();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          },
        },
        'Next',
      ),
    );
  }

  await load();
  void navigate;
}
