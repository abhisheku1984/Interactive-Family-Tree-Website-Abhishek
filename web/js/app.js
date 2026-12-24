/**
 * Application shell: header, footer, routing and the family-access unlock flow.
 */
import { api } from './api.js';
import { applySession, loadSession, state, subscribe, tierLabel } from './state.js';
import { defineRoutes, installLinkHandler, render, navigate, activeRoutePattern } from './router.js';
import { h, s, icon, toast, showModal } from './ui.js';
import { renderHome } from './pages/home.js';
import { renderTree } from './pages/tree.js';
import { renderMembers } from './pages/members.js';
import { renderPerson } from './pages/person.js';
import { renderHistory } from './pages/history.js';
import { renderUpdate } from './pages/update.js';
import { renderAdmin } from './pages/admin.js';

const NAV = [
  { href: '/', label: 'Overview', patterns: ['/'] },
  { href: '/tree', label: 'Family tree', patterns: ['/tree'] },
  { href: '/members', label: 'Members', patterns: ['/members', '/person/:personId'] },
  { href: '/history', label: 'History', patterns: ['/history'] },
  { href: '/update', label: 'Update info', patterns: ['/update', '/add'] },
  { href: '/admin', label: 'Admin', patterns: ['/admin'] },
];

function brandMark() {
  return s(
    'svg',
    { viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
    s('path', { d: 'M12 20v-6M12 14 6.5 10M12 14l5.5-4', stroke: '#C9A227', 'stroke-width': '1.6', 'stroke-linecap': 'round' }),
    s('circle', { cx: '12', cy: '6.5', r: '2.2', fill: '#C9A227' }),
    s('circle', { cx: '5', cy: '9.5', r: '1.9', fill: '#E8D9B5' }),
    s('circle', { cx: '19', cy: '9.5', r: '1.9', fill: '#E8D9B5' }),
  );
}

function renderHeader() {
  const header = document.getElementById('site-header');
  if (!header) return;

  const siteName = state.meta?.site?.name || 'Family Heritage Archive';
  const familyName = state.meta?.site?.familyName || '';
  const active = activeRoutePattern();

  const tierChip =
    state.tier === 'admin'
      ? h('span', { class: 'tier-chip tier-chip--admin' }, h('span', { class: 'tier-dot' }), tierLabel(state.tier))
      : state.tier === 'family'
        ? h('span', { class: 'tier-chip tier-chip--family' }, h('span', { class: 'tier-dot' }), tierLabel(state.tier))
        : null;

  const actions = [];

  if (state.tier === 'public' && state.capabilities.familyAccessConfigured) {
    actions.push(h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: openUnlockModal }, icon('lock', { size: 14 }), 'Family access'));
  }
  if (state.tier !== 'public') {
    actions.push(
      h(
        'button',
        {
          class: 'btn btn--ghost btn--small',
          type: 'button',
          onclick: async () => {
            await api.logout();
            await loadSession();
            toast('Signed out — browsing as a visitor.', { type: 'success' });
            render({ scroll: false });
          },
        },
        'Sign out',
      ),
    );
  }

  header.replaceChildren(
    h(
      'div',
      { class: 'container header-inner' },
      h(
        'a',
        { class: 'brand', href: '/' },
        h('span', { class: 'brand__mark' }, brandMark()),
        h('span', { class: 'brand__text' }, h('span', { class: 'brand__name' }, siteName), h('span', { class: 'brand__sub' }, familyName || 'Family archive')),
      ),
      h(
        'nav',
        { class: 'site-nav', 'aria-label': 'Primary' },
        NAV.map((item) =>
          h(
            'a',
            {
              class: 'nav-link',
              href: item.href,
              'aria-current': item.patterns.includes(active) ? 'page' : null,
            },
            item.label,
          ),
        ),
      ),
      h('div', { class: 'header-actions' }, tierChip, ...actions),
    ),
  );
}

function renderFooter() {
  const footer = document.getElementById('site-footer');
  if (!footer) return;
  footer.replaceChildren(
    h(
      'div',
      { class: 'container footer-inner' },
      h(
        'div',
        {},
        h('div', { style: { fontFamily: 'var(--serif)', fontSize: '1rem', color: 'var(--navy)', marginBottom: '6px' } }, state.meta?.site?.name || 'Family Heritage Archive'),
        h(
          'p',
          { class: 'footer-note', style: { margin: 0 } },
          'A private archive maintained by the family. Records are published only after verification, and living family members are shown publicly only with consent.',
        ),
      ),
      h(
        'div',
        {},
        h(
          'div',
          { class: 'footer-links' },
          NAV.slice(0, 5).map((item) => h('a', { href: item.href }, item.label)),
          h('a', { href: '/admin' }, 'Admin'),
        ),
        h(
          'p',
          { class: 'footer-note', style: { margin: '10px 0 0', textAlign: 'right' } },
          state.meta?.lastSyncedAt ? `Data last synced ${new Date(state.meta.lastSyncedAt).toLocaleString()}` : '',
        ),
      ),
    ),
  );
}

function openUnlockModal() {
  const input = h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: 'Family access code', 'aria-label': 'Family access code' });
  const errorNode = h('p', { class: 'field-error', role: 'alert' });

  const { close } = showModal({
    title: 'Family access',
    body: h(
      'div',
      { class: 'stack' },
      h('p', { class: 'small muted', style: { margin: 0 } }, 'Records marked family-only are visible to relatives who have the family access code. Ask a family administrator if you do not have it.'),
      h('div', { class: 'field' }, h('label', {}, 'Access code'), input),
      errorNode,
    ),
    actions: [
      h('button', { class: 'btn btn--ghost btn--small', onclick: close }, 'Cancel'),
      h(
        'button',
        {
          class: 'btn btn--small',
          onclick: async () => {
            try {
              const payload = await api.unlockFamily(input.value);
              applySession(payload);
              close();
              toast('Family access unlocked for this session.', { type: 'success' });
              render({ scroll: false });
            } catch (error) {
              errorNode.textContent = error.message;
            }
          },
        },
        'Unlock',
      ),
    ],
  });
}

async function boot() {
  defineRoutes(
    {
      '/': renderHome,
      '/tree': renderTree,
      '/members': renderMembers,
      '/person/:personId': renderPerson,
      '/history': renderHistory,
      '/update': renderUpdate,
      // Old links from the Google-Form era still work.
      '/add': renderUpdate,
      '/admin': renderAdmin,
    },
    { onNavigate: () => renderHeader() },
  );

  installLinkHandler();
  document.addEventListener('family:unlock', openUnlockModal);
  document.addEventListener('meta:updated', () => {
    renderHeader();
    renderFooter();
  });
  subscribe(() => renderHeader());

  await loadSession();
  renderHeader();
  renderFooter();
  await render();

  // Refresh the "last synced" line without disturbing the current page.
  setInterval(async () => {
    try {
      const revision = await api.revision();
      if (state.meta && revision.revision !== state.meta.revision) {
        state.meta = { ...state.meta, revision: revision.revision, lastSyncedAt: revision.lastSyncedAt };
        toast('New family records are available. Reload the page to see them.', { type: 'info', timeout: 8000 });
      }
    } catch {
      /* Offline or server restarting: the next page view will surface it. */
    }
  }, 120000);

  void navigate;
}

boot();
