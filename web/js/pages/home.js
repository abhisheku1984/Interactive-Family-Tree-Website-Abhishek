import { api } from '../api.js';
import { rememberMeta } from '../state.js';
import { currentPath } from '../router.js';
import { h, spinner, errorState, pageTitle, icon, displayName } from '../ui.js';
import { personCard, sectionHead, statBlock, callout, generationLabel } from '../components/cards.js';

export async function renderHome({ main }) {
  pageTitle('Family overview');
  main.replaceChildren(h('div', { class: 'container' }, spinner('Loading the family archive…')));

  // This page awaits twice (archive, then gallery). If someone navigates away
  // while the second request is in flight, drawing the overview afterwards
  // would paint over whatever page they moved to, so every await is followed by
  // "am I still the page in the address bar?".
  const page = currentPath();

  let data;
  try {
    data = await api.overview();
    if (currentPath() !== page) return;
  } catch (error) {
    main.replaceChildren(h('div', { class: 'container' }, errorState(error, () => renderHome({ main }))));
    return;
  }

  rememberMeta(data.meta);

  // The gallery is decoration: if it fails, the page still renders.
  let media = { items: [] };
  try {
    media = await api.media();
  } catch {
    media = { items: [] };
  }
  if (currentPath() !== page) return;

  const siteName = data.meta?.site?.name || 'Our Family Heritage';
  const stats = data.stats;

  // An empty archive is not an error: it is the first-run experience. Point
  // people at the update page instead of showing a wall of zeroes.
  if (!stats.people) {
    main.replaceChildren(emptyArchiveView({ siteName }));
    return;
  }

  const maxCount = Math.max(1, ...data.generations.map((row) => row.count));

  const hero = h(
    'section',
    { class: 'hero' },
    h(
      'div',
      { class: 'container' },
      h(
        'div',
        { class: 'hero__grid' },
        h(
          'div',
          {},
          h('div', { class: 'eyebrow' }, 'A private family archive'),
          h('h1', {}, 'The story of ', h('em', {}, siteName)),
          h(
            'p',
            { class: 'hero__lede' },
            `Every photograph, village and remembered story in one place — ${stats.people} family members across ${stats.generations} generations, kept by the family, for the family.`,
          ),
          h(
            'div',
            { class: 'hero__actions' },
            h('a', { class: 'btn', href: '/tree' }, icon('tree', { size: 16 }), 'Explore the family tree'),
            h('a', { class: 'btn btn--ghost', href: '/members' }, 'Browse all members'),
          ),
        ),
        h(
          'aside',
          { class: 'hero__art' },
          h('div', { class: 'hero__art-title' }, 'Generations recorded'),
          h('div', { class: 'hero__art-sub' }, `${stats.generations} layers of family history`),
          h(
            'div',
            { class: 'hero__ladder' },
            data.generations.slice(0, 7).map((row) =>
              h(
                'div',
                { class: 'ladder-row' },
                h('span', { class: 'ladder-label' }, generationLabel(row.generation)),
                h('span', { class: 'ladder-bar', style: { width: `${Math.max(8, (row.count / maxCount) * 100)}px` } }),
                h('span', { class: 'ladder-count' }, String(row.count)),
              ),
            ),
          ),
        ),
      ),
      h(
        'div',
        { class: 'stat-grid' },
        statBlock(stats.people, 'Family members'),
        statBlock(stats.generations, 'Generations'),
        statBlock(stats.living, 'Living today'),
        statBlock(stats.villages, 'Villages & towns'),
        statBlock(stats.branches, 'Family branches'),
      ),
    ),
  );

  const recent = data.recent || [];
  const branches = data.branches || [];

  const howItWorks = h(
    'section',
    { class: 'section' },
    h(
      'div',
      { class: 'container' },
      sectionHead({
        eyebrow: 'How this works',
        title: 'Submitted by the family, verified by the family',
        description:
          'Relatives fill in a short Google Form. Responses are stored in the family Google Sheet, and this site reads that sheet directly — no one has to copy data by hand.',
      }),
      h(
        'div',
        { class: 'person-grid' },
        [
          {
            icon: 'plus',
            title: '1 · Submit a form',
            body: 'Each family member fills in their details — names, dates, places, photographs and who their parents and spouse are.',
          },
          {
            icon: 'shield',
            title: '2 · Stored in the family sheet',
            body: 'Answers land in the family Google Sheet. Personal contact details stay with the family and are never shown publicly.',
          },
          {
            icon: 'tree',
            title: '3 · Verified, then published',
            body: 'An administrator checks relationships and duplicates. Once verified, the person appears in the tree and in this archive.',
          },
        ].map((item) =>
          h(
            'article',
            { class: 'card' },
            h('div', { style: { color: 'var(--gold)', marginBottom: '10px' } }, icon(item.icon, { size: 26 })),
            h('h3', {}, item.title),
            h('p', { class: 'muted small', style: { margin: 0 } }, item.body),
          ),
        ),
      ),
    ),
  );

  const branchSection = branches.length
    ? h(
        'section',
        { class: 'section' },
        h(
          'div',
          { class: 'container' },
          sectionHead({ eyebrow: 'Branches', title: 'The family across its branches' }),
          h(
            'div',
            { class: 'relation-links' },
            branches.map((branch) =>
              h('a', { class: 'person-chip', href: `/members?branch=${encodeURIComponent(branch)}` }, h('span', { class: 'person-chip__name' }, branch)),
            ),
          ),
        ),
      )
    : null;

  const privacySection = h(
    'section',
    { class: 'section' },
    h(
      'div',
      { class: 'container' },
      callout({
        type: 'info',
        title: 'What visitors can see',
        children: h(
          'p',
          { class: 'muted small', style: { margin: '4px 0 0' } },
          `Records marked family-only or private are not shown to visitors, and living family members are only published with their consent — ${stats.hidden} of ${stats.totalRecords} records are currently held back.`,
        ),
      }),
    ),
  );

  const recentSection = recent.length
    ? h(
        'section',
        { class: 'section' },
        h(
          'div',
          { class: 'container' },
          sectionHead({
            eyebrow: 'Latest additions',
            title: 'Recently submitted',
            action: formUrl ? h('a', { class: 'btn btn--ghost btn--small', href: formUrl, target: '_blank', rel: 'noopener' }, 'Add a family member') : h('a', { class: 'btn btn--ghost btn--small', href: '/update' }, 'Add a family member'),
          }),
          h(
            'div',
            { class: 'person-grid' },
            recent.map((entry) =>
              h(
                'a',
                { class: 'person-card', href: `/person/${encodeURIComponent(entry.personId)}` },
                h('div', { class: 'person-card__body' }, h('div', { class: 'person-card__name' }, displayName(entry)), h('div', { class: 'person-card__meta' }, entry.submittedAt || 'Submitted recently')),
              ),
            ),
          ),
        ),
      )
    : null;

  const gallerySection = mediaSection(media.items);

  main.replaceChildren(hero, gallerySection, howItWorks, branchSection, recentSection, privacySection);
}

/**
 * "From the family album": the photos and the video an administrator uploaded.
 * Nothing is drawn when the gallery is empty, so a new site looks untouched.
 */
function mediaSection(items) {
  if (!items?.length) return null;

  const figures = items.map((item) => {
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
  });

  return h(
    'section',
    { class: 'section album' },
    h(
      'div',
      { class: 'container' },
      sectionHead({
        eyebrow: 'From the family album',
        title: 'Photographs and memories',
        action: null,
      }),
      h('div', { class: 'album__grid' }, figures),
    ),
  );
}

/**
 * First-run screen: there are no records yet. Explains the three steps and
 * sends people to the update page rather than a blank tree.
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
        { class: 'muted', style: { maxWidth: '62ch', margin: 0, fontSize: '1.02rem' } },
        'The archive is empty. Add the first family member and the tree, directory and history pages fill in as you go.',
      ),
      h(
        'div',
        { class: 'empty-cta' },
        h('a', { class: 'btn btn--gold', href: '/update' }, icon('edit', { size: 16 }), 'Add the first family member'),
        h('a', { class: 'btn btn--ghost', href: '/update?mode=new' }, 'Add someone you remember'),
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
