/**
 * Small DOM/UI kit. Everything builds real nodes and sets textContent, so
 * family-supplied strings can never be interpreted as HTML.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Create an HTML element. */
export function h(tag, props = {}, ...children) {
  return build(document.createElement(tag), props, children);
}

/** Create an SVG element. */
export function s(tag, props = {}, ...children) {
  return build(document.createElementNS(SVG_NS, tag), props, children);
}

function build(node, props, children) {
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;

    if (key === 'class' || key === 'className') {
      node.setAttribute('class', Array.isArray(value) ? value.filter(Boolean).join(' ') : String(value));
    } else if (key === 'text') {
      node.textContent = String(value);
    } else if (key === 'dataset') {
      for (const [dataKey, dataValue] of Object.entries(value)) {
        if (dataValue !== null && dataValue !== undefined) node.dataset[dataKey] = String(dataValue);
      }
    } else if (key === 'style' && typeof value === 'object') {
      Object.assign(node.style, value);
    } else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'ref' && typeof value === 'function') {
      value(node);
    } else if (value === true) {
      node.setAttribute(key, '');
    } else {
      node.setAttribute(key, String(value));
    }
  }

  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

const ICONS = {
  search: 'M10.5 3a7.5 7.5 0 1 1-4.9 13.2l-3.1 3.1a1 1 0 1 1-1.4-1.4l3.1-3.1A7.5 7.5 0 0 1 10.5 3Zm0 2a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z',
  tree: 'M12 3v6m0 0-5 3m5-3 5 3M7 12v3m10-3v3M4 18h6v-3H4v3Zm10 0h6v-3h-6v3Z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-4 0-7 2.2-7 5v1h14v-1c0-2.8-3-5-7-5Z',
  book: 'M4 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4V4Zm16 0h-3a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h4V4Z',
  plus: 'M12 5v14M5 12h14',
  shield: 'M12 3l7 3v6c0 4.5-3 8-7 9-4-1-7-4.5-7-9V6l7-3Z',
  sync: 'M20 12a8 8 0 0 1-13.6 5.7M4 12a8 8 0 0 1 13.6-5.7M18 3v4h-4M6 21v-4h4',
  close: 'M6 6l12 12M18 6L6 18',
  chevron: 'M9 6l6 6-6 6',
  alert: 'M12 3l9 16H3l9-16Zm0 5v6m0 3v.5',
  check: 'M4 12l5 5L20 6',
  zoomIn: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm0 3v8m-4-4h8M20 20l-3.5-3.5',
  zoomOut: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM7 11h8M20 20l-3.5-3.5',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  refresh: 'M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5',
  link: 'M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1',
  pin: 'M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11Zm0-8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  lock: 'M7 10V8a5 5 0 0 1 10 0v2h1v11H6V10h1Zm2 0h6V8a3 3 0 0 0-6 0v2Z',
  edit: 'M4 20h4L19 9l-4-4L4 16v4Zm11-15 4 4 2-2-4-4-2 2Z',
  upload: 'M12 16V4m0 0L7 9m5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3',
  download: 'M12 4v12m0 0-5-5m5 5 5-5M4 20h16',
  image: 'M4 5h16v14H4V5Zm2 10 4-4 3 3 2-2 3 3M9.5 9.5a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
};

export function icon(name, { size = 16, className = '' } = {}) {
  const path = ICONS[name] || ICONS.user;
  return s(
    'svg',
    { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', class: className, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
    s('path', { d: path }),
  );
}

export function initials(name) {
  const cleaned = String(name || '').trim();
  if (!cleaned) return '?';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const HONORIFIC = /^(shri|sri|shree|srimati|shrimati|smt|mr|mrs|ms|dr|late)\.?\s/i;

/**
 * Names are stored plainly — "Moti Upadhyay" — so they stay easy to search,
 * edit and match against the sheet. Respect is added only when the name is
 * shown: Sri for a man, Smt. for a woman. A name that already carries an
 * honorific is left exactly as the family wrote it.
 */
export function displayName(person) {
  const name = String(person?.fullName ?? '').trim();
  if (!name) return '';
  if (HONORIFIC.test(name)) return name;
  return `${person?.gender === 'female' ? 'Smt.' : 'Sri'} ${name}`;
}

/** Circular portrait with a graceful monogram fallback. */
export function avatar(person, { size = 'md', muted = false } = {}) {
  const name = person?.fullName || 'Unknown';
  const wrap = h('div', { class: `avatar avatar--${size}${muted ? ' avatar--muted' : ''}`, 'aria-hidden': 'true' }, initials(name));

  if (person?.photoUrl) {
    const img = h('img', {
      src: person.photoUrl,
      alt: '',
      loading: 'lazy',
      decoding: 'async',
      referrerpolicy: 'no-referrer',
    });
    img.addEventListener('error', () => img.remove());
    wrap.append(img);
  }
  return wrap;
}

export function badge(text, variant = 'ghost') {
  return h('span', { class: `badge badge--${variant}` }, text);
}

export function visibilityBadge(visibility) {
  const map = { public: ['Public', 'public'], family: ['Family only', 'family'], private: ['Private', 'private'] };
  const [label, variant] = map[visibility] || ['—', 'ghost'];
  return badge(label, variant);
}

export function statusBadge(status) {
  const map = { verified: ['Verified', 'verified'], pending: ['Pending', 'pending'], rejected: ['Rejected', 'rejected'] };
  const [label, variant] = map[status] || ['Unknown', 'ghost'];
  return badge(label, variant);
}

/** "1898 – 1971" style lifespan, tolerant of partial dates. */
export function lifeSpan(person) {
  const birth = person?.yearBorn ?? (person?.dateOfBirth ? Number(String(person.dateOfBirth).slice(0, 4)) : null);
  const death = person?.dateOfDeath ? Number(String(person.dateOfDeath).slice(0, 4)) : null;
  if (!birth && !death) return person?.isLiving ? 'Living' : '';
  if (birth && death) return `${birth} – ${death}`;
  if (birth) return person?.isLiving === false && person?.isDeceased ? `${birth} –` : `Born ${birth}`;
  return `Died ${death}`;
}

export function formatDateLabel(value) {
  if (!value) return '';
  if (/^\d{4}$/.test(value)) return value;
  const [y, m, d] = String(value).split('-').map(Number);
  if (!y || !m || !d) return String(value);
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${d} ${months[m - 1]} ${y}`;
}

export function spinner(label = 'Loading…') {
  return h('div', { class: 'state' }, h('div', { class: 'spinner', role: 'status', 'aria-label': label }), h('p', { class: 'small muted' }, label));
}

export function skeletonCards(count = 6) {
  return h(
    'div',
    { class: 'person-grid', 'aria-hidden': 'true' },
    Array.from({ length: count }, () => h('div', { class: 'skeleton skeleton--card' })),
  );
}

export function emptyState({ title = 'Nothing here yet', message = '', action = null } = {}) {
  return h(
    'div',
    { class: 'state' },
    h('div', { class: 'state__icon' }, icon('book', { size: 44 })),
    h('h3', {}, title),
    message ? h('p', {}, message) : null,
    action,
  );
}

export function errorState(error, onRetry) {
  const isAuth = error?.status === 401 || error?.code === 'auth_required';
  return h(
    'div',
    { class: 'state' },
    h('div', { class: 'state__icon', style: { color: 'var(--rose)' } }, icon(isAuth ? 'lock' : 'alert', { size: 44 })),
    h('h3', {}, isAuth ? 'Sign in required' : 'That did not load'),
    h('p', {}, error?.message || 'Something went wrong while loading this page.'),
    onRetry ? h('button', { class: 'btn btn--ghost btn--small', onclick: onRetry }, icon('refresh', { size: 15 }), 'Try again') : null,
  );
}

export function toast(message, { type = 'info', timeout = 4200 } = {}) {
  const region = document.getElementById('toast-region');
  if (!region) return;
  const node = h(
    'div',
    { class: `toast toast--${type}`, role: 'status' },
    icon(type === 'error' ? 'alert' : type === 'success' ? 'check' : 'shield', { size: 17 }),
    h('span', {}, message),
  );
  region.append(node);
  setTimeout(() => {
    node.style.opacity = '0';
    node.style.transform = 'translateY(6px)';
    setTimeout(() => node.remove(), 220);
  }, timeout);
}

/** Modal dialog with focus trapping and Escape handling. */
export function showModal({ title, body, actions = [], wide = false, onClose = null }) {
  // `actions` may be an array, or a function receiving the closer. The second
  // form exists because building a Cancel button needs `close`, and a plain
  // array is evaluated before `close` is initialised — which threw
  // "Cannot access 'close' before initialization" the moment a modal opened.
  const root = document.getElementById('modal-root');
  const previouslyFocused = document.activeElement;

  const close = () => {
    backdrop.remove();
    document.removeEventListener('keydown', onKeydown);
    if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus();
    onClose?.();
  };

  const onKeydown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
    if (event.key === 'Tab') {
      const focusables = [...dialog.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(
        (el) => !el.hasAttribute('disabled'),
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  const actionNodes = typeof actions === 'function' ? actions(close) : actions;

  const dialog = h(
    'div',
    { class: `modal${wide ? ' modal--wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title, style: { position: 'relative' } },
    h('button', { class: 'modal__close', 'aria-label': 'Close dialog', onclick: close }, icon('close', { size: 15 })),
    h('h3', {}, title),
    body,
    actionNodes.length ? h('div', { class: 'toolbar', style: { marginTop: '20px', justifyContent: 'flex-end' } }, actionNodes) : null,
  );

  const backdrop = h(
    'div',
    {
      class: 'modal-backdrop',
      onclick: (event) => {
        if (event.target === backdrop) close();
      },
    },
    dialog,
  );

  root.append(backdrop);
  document.addEventListener('keydown', onKeydown);
  setTimeout(() => {
    const target = dialog.querySelector('input, button:not(.modal__close)');
    target?.focus();
  }, 30);

  return { close, dialog };
}

export function confirmDialog({ title = 'Are you sure?', message = '', confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    showModal({
      title,
      body: h('p', { class: 'muted' }, message),
      onClose: () => finish(false),
      actions: (dismiss) => [
        h('button', { class: 'btn btn--ghost btn--small', onclick: () => { finish(false); dismiss(); } }, 'Cancel'),
        h(
          'button',
          {
            class: `btn btn--small ${danger ? 'btn--danger' : ''}`,
            onclick: () => {
              finish(true);
              dismiss();
            },
          },
          confirmLabel,
        ),
      ],
    });
  });
}

export function debounce(fn, wait = 260) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

let siteName = 'Family Heritage Archive';
let currentTitle = '';

/**
 * The configured site name comes from the API, so titles are composed rather
 * than string-replaced after the fact.
 */
export function setSiteName(name) {
  if (name) siteName = String(name);
  pageTitle(currentTitle);
}

/**
 * A name chosen in Admin → Pages beats the one on the server.
 *
 * Kept here, in the module everything already imports, so the header, the tab
 * title and the footer all resolve it the same way without the modules importing
 * each other in a circle.
 */
let nameOverride = '';

export function setSiteNameOverride(name) {
  nameOverride = String(name || '').trim();
  if (nameOverride) setSiteName(nameOverride);
}

export function effectiveSiteName(configured) {
  return nameOverride || String(configured || '').trim();
}

export function pageTitle(title) {
  currentTitle = title || '';
  document.title = currentTitle ? `${currentTitle} · ${siteName}` : siteName;
}

/**
 * True when the site is running inside another page (a preview pane, an
 * embed). Browsers increasingly block the cookies those contexts need, so the
 * UI offers a way out instead of failing silently.
 */
export function isEmbedded() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function openInNewTabHint({ message = 'If signing in does not stick, this embedded preview is blocking the session cookie.' } = {}) {
  if (!isEmbedded()) return null;
  return h(
    'div',
    { class: 'embed-hint' },
    icon('alert', { size: 16 }),
    h('span', {}, message),
    h(
      'a',
      { class: 'btn btn--ghost btn--small', href: window.location.href, target: '_blank', rel: 'noopener' },
      'Open in a new tab',
    ),
  );
}
