/**
 * Minimal history-API router. Routes are patterns like '/person/:personId'.
 */
const routes = [];
let onNavigate = null;
let current = null;

export function defineRoutes(table, hooks = {}) {
  routes.length = 0;
  for (const [pattern, handler] of Object.entries(table)) {
    routes.push({ pattern, segments: pattern.split('/').filter(Boolean), handler });
  }
  onNavigate = hooks.onNavigate || null;
}

export function matchRoute(pathname) {
  const parts = pathname.split('/').filter(Boolean);
  for (const route of routes) {
    if (route.segments.length !== parts.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < route.segments.length; i += 1) {
      const segment = route.segments[i];
      if (segment.startsWith(':')) params[segment.slice(1)] = decodeURIComponent(parts[i]);
      else if (segment !== parts[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return { route, params };
  }
  return null;
}

export function navigate(path, { replace = false, scroll = true } = {}) {
  const url = new URL(path, window.location.origin);
  const target = `${url.pathname}${url.search}`;
  if (target === `${window.location.pathname}${window.location.search}` && !replace) return;

  if (replace) window.history.replaceState({}, '', target);
  else window.history.pushState({}, '', target);

  render({ scroll });
}

export function currentPath() {
  return window.location.pathname;
}

export async function render({ scroll = true } = {}) {
  const match = matchRoute(window.location.pathname);
  const main = document.getElementById('main');
  if (!main) return;

  current = match;

  if (!match) {
    onNavigate?.(null);
    const { emptyState } = await import('./ui.js');
    main.replaceChildren(
      emptyState({
        title: 'Page not found',
        message: `There is nothing at ${window.location.pathname}.`,
        action: Object.assign(document.createElement('a'), { className: 'btn btn--ghost', href: '/', textContent: 'Back to the overview' }),
      }),
    );
    return;
  }

  onNavigate?.(match);
  if (scroll) window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });

  try {
    await match.route.handler({ params: match.params, main, path: window.location.pathname, search: new URLSearchParams(window.location.search) });
  } catch (error) {
    const { errorState } = await import('./ui.js');
    main.replaceChildren(errorState(error, () => render({ scroll: false })));
  }
}

/** Delegate clicks on internal links so we never hard-reload the SPA. */
export function installLinkHandler() {
  document.addEventListener('click', (event) => {
    const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!anchor) return;
    if (anchor.target === '_blank' || anchor.hasAttribute('download')) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;

    const href = anchor.getAttribute('href');
    if (!href || href.startsWith('http') || href.startsWith('mailto:') || href.startsWith('#')) return;

    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin) return;

    event.preventDefault();
    navigate(`${url.pathname}${url.search}`);
  });

  window.addEventListener('popstate', () => render({ scroll: false }));
}

export function activeRoutePattern() {
  return current?.route?.pattern || null;
}
