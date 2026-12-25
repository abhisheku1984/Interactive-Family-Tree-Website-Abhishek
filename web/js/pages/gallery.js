/**
 * The gallery — the front page of the site.
 *
 * The family's photographs and video, kept by the family. Everything here is
 * public: once an administrator adds a picture in Admin → Media, it appears on
 * this page for everyone who visits.
 *
 * The page is deliberately unconditional. The album used to be a section inside
 * the statistics page and was hidden while it was empty, which read as "there is
 * no gallery". Now the gallery is the page: with pictures it shows them, and
 * without any it says so and points at the place pictures are added.
 */
import { api } from '../api.js';
import { currentPath } from '../router.js';
import { rememberMeta } from '../state.js';
import { h, spinner, errorState, pageTitle, icon } from '../ui.js';
import { callout } from '../components/cards.js';
import { content } from '../content.js';

export async function renderGallery({ main }) {
  pageTitle('Family album');
  main.replaceChildren(h('div', { class: 'container' }, spinner('Opening the family album…')));

  // Two requests, one page: if someone navigates away mid-flight, the late
  // answer must not paint over the page they moved to.
  const page = currentPath();

  let meta = null;
  try {
    const overview = await api.overview();
    meta = overview.meta;
    rememberMeta(meta);
    if (currentPath() !== page) return;
  } catch {
    // The statistics are a nicety here, not the content: a failure to read them
    // must not take the photographs down with it.
    meta = null;
  }

  let payload;
  try {
    payload = await api.media();
  } catch (error) {
    main.replaceChildren(h('div', { class: 'container' }, errorState(error, () => renderGallery({ main }))));
    return;
  }
  if (currentPath() !== page) return;

  const items = Array.isArray(payload?.items) ? payload.items : [];
  const siteName = meta?.site?.name || 'Our Family Heritage';

  // A brand new site with nothing in it at all: explain the first steps rather
  // than showing an empty album frame.
  if (!items.length && meta && meta.stats && !meta.stats.people) {
    main.replaceChildren(emptyArchiveView({ siteName }));
    return;
  }

  main.replaceChildren(albumPage({ siteName, items, maxBytes: payload?.maxBytes }));
}

/** The page itself: heading, then the pictures. */
export function albumPage({ siteName, items = [], maxBytes = null }) {
  const photos = items.filter((item) => item.kind !== 'video').length;
  const videos = items.length - photos;
  const counted = [
    photos ? `${photos} photograph${photos === 1 ? '' : 's'}` : null,
    videos ? `${videos} video${videos === 1 ? '' : 's'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return h(
    'section',
    { class: 'section album gallery-page' },
    h(
      'div',
      { class: 'container' },
      h(
        'div',
        { class: 'gallery-page__head' },
        h('div', { class: 'eyebrow' }, content('gallery.eyebrow', 'From the family album')),
        h('h1', { class: 'gallery-page__title' }, content('gallery.title', 'The {family} in pictures')),
        h(
          'p',
          { class: 'gallery-page__lede' },
          items.length
            ? `${counted}, kept by the family for the family.`
            : content(
                'gallery.lede',
                'Photographs and video of the family — the house, the village, the weddings, the faces behind the names in the tree.',
              ),
        ),
        h(
          'div',
          { class: 'gallery-page__actions' },
          h('a', { class: 'btn btn--ghost', href: '/tree' }, icon('tree', { size: 16 }), 'Explore the family tree'),
          h('a', { class: 'btn btn--ghost', href: '/members' }, 'Browse all members'),
        ),
      ),
      items.length
        ? h('div', { class: 'album__grid album__grid--page' }, items.map(albumFigure))
        : emptyAlbumView(maxBytes),
    ),
  );
}

/** One photograph, or one video with its own controls. */
function albumFigure(item) {
  const media =
    item.kind === 'video'
      ? h('video', {
          class: 'album__media',
          src: item.url,
          controls: true,
          preload: 'metadata',
          playsinline: true,
        })
      : h('img', {
          class: 'album__media',
          src: item.url,
          alt: item.caption || 'A photograph from the family album',
          loading: 'lazy',
          decoding: 'async',
        });

  return h(
    'figure',
    { class: item.kind === 'video' ? 'album__item album__item--video' : 'album__item' },
    media,
    item.caption || item.year
      ? h(
          'figcaption',
          { class: 'album__caption' },
          item.caption ? h('span', {}, item.caption) : null,
          item.year ? h('span', { class: 'album__year' }, item.year) : null,
        )
      : null,
  );
}

/**
 * The gallery with nothing in it. Says which door to use rather than leaving a
 * visitor wondering whether the album is broken.
 */
export function emptyAlbumView(maxBytes = null) {
  return h(
    'div',
    { class: 'album-empty' },
    h('div', { class: 'album-empty__mark' }, icon('image', { size: 26 })),
    h('h2', {}, 'No photographs yet'),
    h(
      'p',
      { class: 'muted' },
      'An administrator adds them from the admin page: Admin → Media → choose the pictures → Add to the gallery. They appear here straight away.',
    ),
    h('div', { class: 'empty-cta' }, h('a', { class: 'btn btn--gold', href: '/admin' }, icon('upload', { size: 16 }), 'Add photographs')),
    maxBytes
      ? h('p', { class: 'tiny muted' }, `Photos up to ${Math.round(maxBytes / 1024 / 1024)} MB each; MP4 and WebM video too.`)
      : null,
  );
}

/**
 * First-run screen: there are no records and no pictures yet. Explains the three
 * steps and sends people to the update page rather than a blank tree.
 */
export function emptyArchiveView({ siteName }) {
  const steps = [
    {
      title: 'Add yourself',
      body: 'Your name, a birth year, and who your parents were. A partial record is fine — everything can be added later.',
    },
    {
      title: 'Add your family around you',
      body: 'Once a few people exist, link them: father, mother, spouse. The tree, generations and cousins are all derived from those links.',
    },
    {
      title: 'Share the access code',
      body: 'Relatives with the family code can correct their own details, so the archive stays accurate without one person maintaining it.',
    },
  ];

  return h(
    'div',
    { class: 'container', style: { paddingTop: '48px', paddingBottom: '64px', maxWidth: '960px' } },
    h(
      'div',
      { class: 'stack', style: { gap: '10px', textAlign: 'center', alignItems: 'center' } },
      h('div', { class: 'eyebrow' }, 'A private family archive'),
      h('h1', { style: { margin: 0, fontSize: 'clamp(2rem, 4vw, 3rem)', lineHeight: 1.1 } }, 'The story of ', h('em', {}, siteName)),
      h(
        'p',
        { class: 'muted', style: { maxWidth: '62ch', margin: 0 } },
        'The archive is empty. Add the first family member and the tree, gallery and history pages fill in as you go.',
      ),
      h(
        'div',
        { class: 'empty-cta' },
        h('a', { class: 'btn btn--gold', href: '/update' }, icon('edit', { size: 16 }), 'Add the first family member'),
        h('a', { class: 'btn btn--ghost', href: '/admin' }, 'Add photographs from the admin page'),
      ),
    ),
    h(
      'div',
      { class: 'card card--raised', style: { marginTop: '32px', display: 'grid', gap: '22px' } },
      h('div', { class: 'eyebrow' }, 'How it works'),
      h(
        'div',
        { class: 'steps' },
        steps.map((step, index) =>
          h(
            'div',
            { class: 'step' },
            h('div', { class: 'step__num' }, String(index + 1)),
            h('div', {}, h('h4', {}, step.title), h('p', {}, step.body)),
          ),
        ),
      ),
      callout({
        type: 'info',
        title: 'Privacy is set per person',
        children: h(
          'p',
          { class: 'small muted', style: { margin: '4px 0 0' } },
          'Each record can be public, family-only or private, and a living person is only shown publicly once consent is recorded. Contact details are never shown to visitors.',
        ),
      }),
    ),
  );
}
