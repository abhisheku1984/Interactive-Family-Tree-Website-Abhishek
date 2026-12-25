import { api } from '../api.js';
import { rememberMeta } from '../state.js';
import { h, spinner, errorState, pageTitle, avatar, emptyState, badge, displayName } from '../ui.js';
import { sectionHead, callout } from '../components/cards.js';
import { content } from '../content.js';

export async function renderHistory({ main }) {
  pageTitle('Family history');
  main.replaceChildren(h('div', { class: 'container' }, spinner('Gathering family stories…')));

  let data;
  try {
    data = await api.history();
  } catch (error) {
    main.replaceChildren(h('div', { class: 'container' }, errorState(error, () => renderHistory({ main }))));
    return;
  }

  rememberMeta(data.meta);

  const stories = data.stories || [];

  main.replaceChildren(
    h(
      'div',
      { class: 'container', style: { paddingTop: '40px' } },
      sectionHead({
        eyebrow: content('history.eyebrow', 'Archive'),
        title: content('history.title', 'Family history'),
        level: 1,
        description: content(
          'history.description',
          'The stories behind the names — migrations, trades, turning points and the small details that rarely make it into a family tree.',
        ),
      }),
      data.branches.length
        ? h(
            'div',
            { class: 'relation-links', style: { marginBottom: '24px' } },
            data.villages.map((village) => h('span', { class: 'person-chip person-chip--muted' }, village)),
            data.branches.map((branch) => h('span', { class: 'person-chip person-chip--muted' }, branch)),
          )
        : null,
      stories.length
        ? stories.map((story) =>
            h(
              'article',
              { class: 'story' },
              h(
                'div',
                { class: 'story__portrait' },
                avatar({ fullName: story.fullName, photoUrl: story.photoUrl }, { size: 'lg', muted: story.isLiving === false }),
                story.yearBorn ? h('div', { class: 'story__year' }, story.yearDied ? `${story.yearBorn}–${story.yearDied}` : String(story.yearBorn)) : null,
                badge(`Generation ${(story.generation ?? 0) + 1}`, 'ghost'),
              ),
              h(
                'div',
                { class: 'story__body' },
                h('h3', {}, h('a', { href: `/person/${encodeURIComponent(story.personId)}`, style: { textDecoration: 'none', color: 'inherit' } }, displayName(story))),
                h('div', { class: 'meta' }, [story.village, story.isLiving ? 'Living' : null].filter(Boolean).join(' · ')),
                story.biography ? h('p', {}, story.biography) : null,
                story.historicalNotes ? h('p', { class: 'muted' }, story.historicalNotes) : null,
              ),
            ),
          )
        : emptyState({
            title: 'No stories recorded yet',
            message: 'When family members add a biography or historical note to their submission, their story appears here.',
            action: h('a', { class: 'btn btn--ghost', href: '/update' }, 'Add a family member'),
          }),
      h(
        'div',
        { style: { marginTop: '28px' } },
        callout({
          type: 'info',
          title: 'Help complete the archive',
          children: h(
            'p',
            { class: 'small muted', style: { margin: '4px 0 0' } },
            'If you know a story, a date or a photograph that is missing, add it through Update info — changes appear as soon as they are saved.',
          ),
        }),
      ),
    ),
  );
}
