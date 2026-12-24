/** Reusable presentation pieces shared by the pages. */
import { h, avatar, badge, lifeSpan, icon, visibilityBadge, statusBadge, displayName } from '../ui.js';

export function generationLabel(generation) {
  const labels = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];
  return `${labels[generation] ?? `${generation + 1}th`} generation`;
}

export function personCard(person, { showBadges = true, showGeneration = true, href = null } = {}) {
  const meta = [];
  const span = lifeSpan(person);
  if (span) meta.push(span);
  if (person.ancestralVillage) meta.push(person.ancestralVillage);

  const card = h(
    'a',
    {
      class: `person-card${person.placeholder ? ' person-card--placeholder' : ''}`,
      href: href || `/person/${encodeURIComponent(person.personId)}`,
    },
    avatar(person, { size: 'md', muted: Boolean(person.placeholder || person.isLiving === false) }),
    h(
      'div',
      { class: 'person-card__body' },
      h('div', { class: 'person-card__name' }, displayName(person) || 'Unknown'),
      h('div', { class: 'person-card__meta' }, meta.join(' · ') || person.profession || '—'),
      showBadges
        ? h(
            'div',
            { class: 'person-card__tags' },
            showGeneration && Number.isInteger(person.generation) ? badge(generationLabel(person.generation), 'ghost') : null,
            person.isLiving ? badge('Living', 'public') : null,
            person.status && person.status !== 'verified' ? statusBadge(person.status) : null,
          )
        : null,
    ),
  );

  return card;
}

export function personChip(person, { muted = false } = {}) {
  if (!person) return null;
  if (person.hidden) {
    return h('span', { class: 'person-chip person-chip--muted', title: 'This record is private' }, icon('lock', { size: 13 }), 'Private record');
  }
  if (person.placeholder) {
    return h('span', { class: 'person-chip person-chip--muted' }, displayName(person) || 'Unknown');
  }
  return h(
    'a',
    { class: `person-chip${muted ? ' person-chip--muted' : ''}`, href: `/person/${encodeURIComponent(person.personId)}` },
    avatar(person, { size: 'sm', muted: Boolean(person.isLiving === false) }),
    h('span', { class: 'person-chip__name' }, displayName(person)),
  );
}

export function statBlock(value, label) {
  return h('div', { class: 'stat' }, h('div', { class: 'stat__value' }, value), h('div', { class: 'stat__label' }, label));
}

export function sectionHead({ eyebrow, title, description, action, level = 2 }) {
  return h(
    'div',
    { class: 'section__head' },
    h(
      'div',
      {},
      eyebrow ? h('div', { class: 'eyebrow' }, eyebrow) : null,
      h(`h${level}`, {}, title),
      description ? h('p', {}, description) : null,
    ),
    action || null,
  );
}

export function relationGroup(title, people) {
  const list = people.filter(Boolean);
  return h(
    'div',
    { class: 'relation-group' },
    h('div', { class: 'relation-group__title' }, title),
    list.length
      ? h('div', { class: 'relation-links' }, list.map((person) => personChip(person)))
      : h('div', { class: 'small muted' }, 'Not recorded'),
  );
}

export function callout({ type = 'info', title = null, children }) {
  const iconName = type === 'danger' || type === 'warn' ? 'alert' : 'shield';
  return h(
    'div',
    { class: `callout callout--${type}` },
    h('div', { class: 'callout__icon' }, icon(iconName, { size: 22 })),
    h('div', {}, title ? h('strong', {}, title) : null, children),
  );
}

export function detailRow(term, value) {
  if (value === null || value === undefined || value === '') return null;
  return [h('dt', {}, term), h('dd', {}, value)];
}
