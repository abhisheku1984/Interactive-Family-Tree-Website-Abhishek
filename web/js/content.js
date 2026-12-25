/**
 * The site's words, as the browser sees them.
 *
 * One fetch at boot fills a small map; pages then ask for the text they need by
 * key. Every lookup takes the built-in default as its second argument, so a
 * paused database or a failed request shows the site's original wording rather
 * than an empty page — the one failure mode that would be worse than the
 * problem this solves.
 */
import { api } from './api.js';
import { CONTENT_DEFAULTS } from './content-defaults.js';
import { pageTitle, setSiteName, setSiteNameOverride } from './ui.js';
import { state } from './state.js';

let values = { ...CONTENT_DEFAULTS };
let updatedAt = null;
let loaded = false;

/** `{family}` in an editable value becomes the site's name. */
function withFamily(text, family) {
  return String(text).replaceAll('{family}', family || 'family');
}

/**
 * The text for a key, with the default when nothing is set.
 *
 * `fallback` is used when the content could not be fetched at all, so the page
 * still reads correctly on the very first paint.
 */
export function content(key, fallback = '') {
  const value = loaded && typeof values[key] === 'string' && values[key].trim() ? values[key] : '';
  const text = value || fallback || CONTENT_DEFAULTS[key] || '';
  return withFamily(text, siteFamilyName());
}

function siteFamilyName() {
  const chosen = typeof values['site.name'] === 'string' ? values['site.name'].trim() : '';
  if (chosen) return withFamily(chosen, '');
  // Nothing edited yet, so {family} means the name the server was configured
  // with — which is what the page said before any of this existed.
  return state.meta?.site?.name || '';
}

export function contentValues() {
  return { ...values };
}

export function contentUpdatedAt() {
  return updatedAt;
}

/**
 * Apply the pieces that live outside a page's own render: the ticker, and the
 * site name in the header, the footer and the tab title.
 *
 * Both copies of the ticker are set — it is rendered twice so the scroll loops
 * without a gap — and the text is written with `textContent`, so nothing an
 * administrator types can become markup.
 */
export function applyContent() {
  const en = content('ticker.en');
  const hi = content('ticker.hi');
  for (const node of document.querySelectorAll('.disclaimer-strip__text[lang="en"]')) node.textContent = en;
  for (const node of document.querySelectorAll('.disclaimer-strip__text[lang="hi"]')) node.textContent = hi;

  setSiteNameOverride(values['site.name']);
  const brand = document.querySelector('.brand__name');
  const shown = values['site.name']?.trim() || state.meta?.site?.name || '';
  if (brand && shown) brand.textContent = shown;

  document.dispatchEvent(new CustomEvent('content:updated'));
}

/**
 * Fetch the text. Failure is not fatal and is not retried loudly: the defaults
 * are already on screen.
 */
export async function loadContent() {
  try {
    const payload = await api.content();
    if (payload && payload.values && typeof payload.values === 'object') {
      values = { ...CONTENT_DEFAULTS, ...payload.values };
      updatedAt = payload.updatedAt || null;
      loaded = true;
    }
  } catch {
    loaded = false;
  }
  applyContent();
  return values;
}

/** After the administrator saves, so the page they are looking at agrees. */
export function adoptContent(next) {
  if (next && typeof next === 'object') {
    values = { ...CONTENT_DEFAULTS, ...next };
    loaded = true;
  }
  applyContent();
}

/** Re-apply the tab title after a page change, keeping the editable site name. */
export function refreshTitle(title) {
  pageTitle(title);
}
