import { h, pageTitle, icon, toast } from '../ui.js';
import { sectionHead, callout } from '../components/cards.js';
import { state } from '../state.js';
import { api } from '../api.js';

export async function renderAdd({ main }) {
  pageTitle('Add a family member');
  const site = state.meta?.site || {};
  const formUrl = site.googleFormUrl || '';

  let overviewMeta = state.meta;
  if (!overviewMeta) {
    try {
      const data = await api.overview();
      overviewMeta = data.meta;
    } catch {
      overviewMeta = null;
    }
  }
  const url = overviewMeta?.site?.googleFormUrl || formUrl;

  const steps = [
    {
      title: 'Open the family form',
      body: 'The form asks for names, dates, places, photographs and who each person is related to. It takes about five minutes.',
    },
    {
      title: 'Answer the privacy questions',
      body: 'Choose who may see the record (public, family only, or private) and confirm whether a living person consents to being published.',
    },
    {
      title: 'Name the parents precisely',
      body: 'If you know the Person ID of a parent or spouse, add it. If you only know the name, that is fine — but two people with the same name will need an administrator to confirm the link.',
    },
    {
      title: 'Wait for verification',
      body: 'New submissions are marked pending. An administrator checks relationships and duplicates, then publishes the record to the tree.',
    },
  ];

  main.replaceChildren(
    h(
      'div',
      { class: 'container', style: { paddingTop: '40px', maxWidth: '900px' } },
      sectionHead({
        eyebrow: 'Contribute',
        title: 'Add a family member',
        level: 1,
        description: 'Every record in this archive started as a short form filled in by a relative.',
      }),
      h(
        'div',
        { class: 'card card--raised', style: { display: 'grid', gap: '16px', marginBottom: '24px' } },
        h('h3', { style: { margin: 0 } }, 'The family submission form'),
        h(
          'p',
          { class: 'muted small', style: { margin: 0 } },
          'Your answers go into the family Google Sheet, which this site reads. Nothing you submit is published until an administrator verifies it.',
        ),
        url
          ? h('a', { class: 'btn btn--gold', href: url, target: '_blank', rel: 'noopener' }, icon('plus', { size: 16 }), 'Open the Google Form')
          : h(
              'div',
              { class: 'stack' },
              callout({
                type: 'warn',
                title: 'The form link is not configured yet',
                children: h(
                  'p',
                  { class: 'small muted', style: { margin: '4px 0 0' } },
                  'Set GOOGLE_FORM_URL in the server environment to display the submission link here. Until then, ask the family administrator for the form.',
                ),
              }),
            ),
      ),
      h(
        'div',
        { class: 'steps' },
        steps.map((step) =>
          h('div', { class: 'step' }, h('div', { class: 'step__num' }), h('div', {}, h('h4', {}, step.title), h('p', {}, step.body))),
        ),
      ),
      h(
        'div',
        { class: 'stack', style: { marginTop: '28px' } },
        callout({
          type: 'info',
          title: 'What happens to your information',
          children: h(
            'div',
            { class: 'small muted' },
            h('p', { style: { margin: '4px 0 6px' } }, 'Contact details are visible only to signed-in family members, never to visitors.'),
            h('p', { style: { margin: '0' } }, 'Living family members are only published publicly when consent has been recorded.'),
          ),
        }),
        callout({
          type: 'warn',
          title: 'Adding a relationship that already exists?',
          children: h(
            'p',
            { class: 'small muted', style: { margin: '4px 0 0' } },
            'If the person is already in the archive, submit an update rather than a new record. Duplicate submissions are merged by an administrator, and conflicting details are flagged for review.',
          ),
        }),
      ),
      h(
        'div',
        { class: 'toolbar', style: { marginTop: '24px' } },
        h('a', { class: 'btn btn--ghost', href: '/tree' }, 'Explore the tree instead'),
        h(
          'button',
          {
            class: 'btn btn--ghost',
            onclick: async () => {
              try {
                await navigator.clipboard.writeText(window.location.href);
                toast('Form page link copied.', { type: 'success' });
              } catch {
                toast('Could not copy the link.', { type: 'error' });
              }
            },
          },
          'Share this page',
        ),
      ),
    ),
  );
}
