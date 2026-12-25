/**
 * Application shell: header, footer, routing and the family-access unlock flow.
 */
import { api } from './api.js';
import { setSessionToken } from './api.js';
import { applySession, loadSession, state, subscribe, tierLabel } from './state.js';
import { defineRoutes, installLinkHandler, render, navigate, activeRoutePattern } from './router.js';
import { h, s, icon, toast, showModal, openInNewTabHint, isEmbedded, effectiveSiteName } from './ui.js';
import { renderGallery } from './pages/gallery.js';
import { renderTree } from './pages/tree.js';
import { renderMembers } from './pages/members.js';
import { renderPerson } from './pages/person.js';
import { renderHistory } from './pages/history.js';
import { renderUpdate } from './pages/update.js';
import { renderAdmin } from './pages/admin.js';
import { loadContent } from './content.js';

/** Build id baked into the HTML by the server; used to detect stale tabs. */
const PAGE_BUILD = (() => {
  try {
    return document.querySelector('meta[name="app-build"]')?.getAttribute('content') || '';
  } catch {
    return '';
  }
})();

/** A tab left open across a deploy keeps running the code it loaded. Say so. */
function showBuildBanner(build) {
  if (!build || document.getElementById('build-banner')) return;
  document.body.append(
    h(
      'div',
      { class: 'build-banner', id: 'build-banner', role: 'status' },
      icon('refresh', { size: 15 }),
      h('span', {}, 'A newer version of this site is available.'),
      h('button', { class: 'btn btn--small btn--gold', type: 'button', onclick: () => window.location.reload() }, 'Reload'),
    ),
  );
}

const NAV = [
  { href: '/', label: 'Gallery', patterns: ['/'] },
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

  const siteName = effectiveSiteName(state.meta?.site?.name) || 'Family Heritage Archive';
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
            setSessionToken(null);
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
        PAGE_BUILD ? h('p', { class: 'tiny muted', style: { margin: '6px 0 0' } }, `Build ${PAGE_BUILD}`) : null,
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

/**
 * After signing in, ask the server who we are. If the answer is still
 * "visitor", the cookie (and header token) did not stick — say so plainly
 * instead of leaving a page that silently fails to save.
 */
async function verifySessionStuck(expectedTier, errorNode) {
  await loadSession();
  if (state.tier === expectedTier) return true;
  const message = isEmbedded()
    ? 'Signed in, but this embedded preview is blocking the session cookie. Open the site in a new tab and sign in there.'
    : 'Signed in, but the browser did not keep the session. Check that cookies are allowed for this site.';
  if (errorNode) errorNode.textContent = message;
  toast(message, { type: 'error', timeout: 9000 });
  return false;
}

function openUnlockModal() {
  const input = h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: 'Family access code', 'aria-label': 'Family access code' });
  const errorNode = h('p', { class: 'field-error', role: 'alert' });

  showModal({
    title: 'Family access',
    body: h(
      'div',
      { class: 'stack' },
      h('p', { class: 'small muted', style: { margin: 0 } }, 'Records marked family-only are visible to relatives who have the family access code. Ask a family administrator if you do not have it.'),
      h('div', { class: 'field' }, h('label', {}, 'Access code'), input),
      errorNode,
      openInNewTabHint({ message: 'If the code is accepted but nothing unlocks, the embedded preview is blocking cookies.' }),
    ),
    actions: (dismiss) => [
      h('button', { class: 'btn btn--ghost btn--small', onclick: dismiss }, 'Cancel'),
      h(
        'button',
        {
          class: 'btn btn--small',
          onclick: async () => {
            try {
              const payload = await api.unlockFamily(input.value);
              applySession(payload);
              dismiss();
              toast('Family access unlocked for this session.', { type: 'success' });
              // Confirm the session really is honoured before pretending it is.
              await verifySessionStuck('family', errorNode);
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
      '/': renderGallery,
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

  // The site's words come first: the ticker is on screen from the first paint,
  // and pages read their headings while they render.
  await Promise.all([loadSession(), loadContent()]);
  renderHeader();
  renderFooter();
  await render();

  // Refresh the "last synced" line without disturbing the current page.
  setInterval(async () => {
    try {
      const revision = await api.revision();
      if (revision.build && PAGE_BUILD && revision.build !== PAGE_BUILD) {
        showBuildBanner(revision.build);
      }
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
