import { api } from '../api.js';
import { applySession, loadSession, rememberMeta, state } from '../state.js';
import { h, spinner, errorState, pageTitle, icon, avatar, badge, toast, showModal, confirmDialog, statusBadge, visibilityBadge, debounce, openInNewTabHint, isEmbedded } from '../ui.js';
import { sectionHead, statBlock, callout, generationLabel } from '../components/cards.js';
import { adoptContent } from '../content.js';

let activeTab = 'overview';
let cachedData = null;

export async function renderAdmin({ main }) {
  pageTitle('Admin dashboard');

  if (state.tier !== 'admin') {
    main.replaceChildren(loginView(main));
    return;
  }

  main.replaceChildren(h('div', { class: 'container' }, spinner('Loading the family records…')));

  let data;
  try {
    data = await api.adminOverview();
  } catch (error) {
    main.replaceChildren(h('div', { class: 'container' }, errorState(error, () => renderAdmin({ main }))));
    return;
  }

  cachedData = data;
  rememberMeta(data.meta);

  // How many changes are waiting to be approved, for the tab badge. A failure
  // here must not stop the dashboard loading.
  const waiting = await api.adminPending().then((payload) => payload.count).catch(() => null);

  const panel = h('div', { class: 'admin-panel' });
  const nav = h('nav', { class: 'admin-nav', 'aria-label': 'Admin sections' });

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'records', label: 'Records', count: data.records.length },
    { id: 'issues', label: 'Issues', count: data.issues.filter((issue) => issue.level !== 'info').length },
    { id: 'duplicates', label: 'Duplicates', count: data.duplicateCandidates.length },
    { id: 'approvals', label: 'Approvals', count: waiting ?? undefined },
    { id: 'media', label: 'Media' },
    { id: 'pages', label: 'Pages' },
    { id: 'setup', label: 'Setup' },
  ];

  function renderTabs() {
    nav.replaceChildren(
      ...tabs.map((tab) =>
        h(
          'button',
          {
            class: 'admin-nav__item',
            type: 'button',
            'aria-current': activeTab === tab.id ? 'true' : null,
            onclick: () => {
              activeTab = tab.id;
              renderTabs();
              renderPanel();
            },
          },
          h('span', {}, tab.label),
          tab.count !== undefined ? h('span', { class: 'admin-nav__count' }, String(tab.count)) : null,
        ),
      ),
    );
  }

  function renderPanel() {
    panel.replaceChildren(...[panelFor(activeTab, data, reload)].flat(Infinity).filter(Boolean));
  }

  async function reload() {
    await renderAdmin({ main });
  }

  renderTabs();
  renderPanel();

  // h() tolerates null children, but replaceChildren() would stringify one as
  // the text "null": the conditional banner below has to be filtered out.
  main.replaceChildren(
    ...[
    h(
      'div',
      { class: 'container', style: { paddingTop: '32px' } },
      h(
        'div',
        { class: 'section__head' },
        h('div', {}, h('div', { class: 'eyebrow' }, 'Administration'), h('h1', { style: { fontSize: '1.9rem', margin: 0 } }, 'Manage the family archive')),
        h(
          'div',
          { class: 'toolbar' },
          h(
            'button',
            {
              class: 'btn btn--ghost btn--small',
              onclick: async (event) => {
                const button = event.currentTarget;
                button.disabled = true;
                try {
                  const result = await api.adminSync();
                  toast(`Re-read the sheet: ${result.people} people, ${result.issues.error} errors.`, { type: 'success' });
                  await reload();
                } catch (error) {
                  toast(error.message, { type: 'error' });
                  button.disabled = false;
                }
              },
            },
            icon('sync', { size: 15 }),
            'Sync now',
          ),
          // On every tab, not buried in Setup: the one action that protects the
          // family's records should never be more than one click away.
          h(
            'a',
            { class: 'btn btn--ghost btn--small', href: '/api/admin/export', title: 'Download the whole archive as a JSON file' },
            icon('download', { size: 15 }),
            'Download backup',
          ),
          h(
            'button',
            {
              class: 'btn btn--ghost btn--small',
              onclick: async () => {
                await api.logout();
                await loadSession();
                toast('Signed out.', { type: 'success' });
                window.location.href = '/';
              },
            },
            'Sign out',
          ),
        ),
      ),
      // Where the records live, said in plain words when a redeploy would erase
      // them. Without this the archive looked healthy right up until it was
      // gone, and the first anyone knew was an empty site.
      storageWarning(data.storage),
      data.capabilities.writeBack
        ? null
        : callout({
            type: 'warn',
            title: 'Read-only mode',
            children: h(
              'p',
              { class: 'small muted', style: { margin: '4px 0 0' } },
              'This deployment cannot write back to the sheet, so verification, editing and merging are disabled. Set SHEETS_WRITE_BACK=true and share the spreadsheet with the service account as Editor to enable them.',
            ),
          }),
      h('div', { class: 'admin-shell', style: { marginTop: '18px' } }, nav, panel),
    ),
    ].filter(Boolean),
  );
}

/**
 * The storage verdict from the server, when it is bad news. Silent when the
 * archive is on a disk that survives a redeploy: a permanent red banner would
 * be ignored, and this one has to be read the first time it appears.
 */
export function storageWarning(storage) {
  if (!storage || !storage.perishable) return null;

  return callout({
    type: 'danger',
    title: storage.headline,
    children: [
      h('p', { class: 'small', style: { margin: '6px 0 10px', maxWidth: '70ch' } }, storage.detail),
      (storage.fixes || []).length
        ? h(
            'ol',
            { class: 'small', style: { margin: '0 0 12px', paddingLeft: '20px', maxWidth: '70ch' } },
            (storage.fixes || []).map((fix) => h('li', { style: { marginBottom: '4px' } }, fix)),
          )
        : null,
      h(
        'div',
        { class: 'toolbar' },
        h('a', { class: 'btn btn--small', href: storage.downloadPath || '/api/admin/export' }, icon('download', { size: 15 }), 'Download a copy now'),
        h('span', { class: 'small muted' }, 'Keep it outside this service — in Drive, or on your phone.'),
      ),
    ].filter(Boolean),
  });
}

function loginView(main) {
  const passwordInput = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', placeholder: 'Administrator password', 'aria-label': 'Administrator password' });
  const errorNode = h('p', { class: 'field-error', role: 'alert' });
  const button = h('button', { class: 'btn btn--block', type: 'submit' }, icon('shield', { size: 16 }), 'Sign in');

  const form = h(
    'form',
    {
      class: 'card card--raised stack',
      style: { maxWidth: '420px', margin: '60px auto' },
      onsubmit: async (event) => {
        event.preventDefault();
        errorNode.textContent = '';
        button.disabled = true;
        try {
          const payload = await api.loginAdmin(passwordInput.value);
          applySession(payload);
          // Make sure the session is actually honoured before showing a
          // dashboard that would fail on every request.
          await loadSession();
          if (state.tier !== 'admin') {
            const message = isEmbedded()
              ? 'Signed in, but this embedded preview is blocking the session cookie. Use “Open in a new tab”, then sign in there.'
              : 'Signed in, but the browser did not keep the session. Allow cookies for this site and try again.';
            throw new Error(message);
          }
          toast('Signed in as administrator.', { type: 'success' });
          await renderAdmin({ main });
        } catch (error) {
          errorNode.textContent = error.message;
          button.disabled = false;
        }
      },
    },
    h('div', {},
      h('div', { class: 'eyebrow' }, 'Restricted'),
      h('h2', { style: { marginBottom: '6px' } }, 'Administrator sign-in'),
      h('p', { class: 'muted small' }, 'Verifying submissions, correcting relationships and merging duplicates requires an administrator session.'),
    ),
    h('div', { class: 'field' }, h('label', { for: 'admin-password' }, 'Password'), passwordInput),
    errorNode,
    button,
    h('p', { class: 'tiny muted', style: { margin: 0 } }, 'Sessions expire automatically. Sign-ins are rate limited.'),
    openInNewTabHint({ message: 'Signing in from an embedded preview can be blocked by cookie settings.' }),
  );

  passwordInput.id = 'admin-password';
  return h('div', { class: 'container' }, form);
}

/** Field names as a person reads them, for the approval list. */
const FIELD_LABELS = {
  fullName: 'Name',
  nickname: 'Also known as',
  gender: 'Gender',
  dateOfBirth: 'Date of birth',
  dateOfDeath: 'Date of death',
  isDeceased: 'Deceased',
  birthplace: 'Birthplace',
  ancestralVillage: 'Ancestral village',
  education: 'Education',
  profession: 'Profession',
  familyBackground: 'Family background',
  biography: 'Biography',
  historicalNotes: 'Historical notes',
  fatherId: 'Father',
  motherId: 'Mother',
  spouseIds: 'Spouse',
  familyBranchId: 'Branch',
  visibility: 'Who can see this',
  consentGiven: 'Consent to publish',
  photoUrl: 'Photograph link',
  email: 'Email',
  phone: 'Phone',
};

function fieldLabel(field) {
  return FIELD_LABELS[field] || field;
}

/**
 * Changes a relative has sent and the administrator has not yet accepted.
 *
 * Nothing here is on the site: each row is a proposal, with the before → after
 * of every field that actually differs. Approving writes it; discarding throws
 * it away. The live record is untouched until one of those happens, so a
 * correction can never take a person off the public site while it waits.
 */
function approvalsPanel(data, reload) {
  const wrap = h('div', { class: 'stack', style: { gap: '12px' } }, h('span', { class: 'small muted' }, 'Loading waiting changes…'));

  function nameFor(personId) {
    const record = data.records.find((candidate) => candidate.personId === personId);
    if (record) return record.fullName || personId;
    return personId;
  }

  function when(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  function proposalCard(item) {
    const isNewPerson = item.kind === 'create';
    const proposedName = item.changes.find((change) => change.field === 'fullName')?.to || '';
    const title = isNewPerson
      ? `New person: ${proposedName || '(no name given)'}`
      : nameFor(item.personId);

    const rows = item.changes.map((change) =>
      h(
        'div',
        { class: 'diff-row' },
        h('div', { class: 'diff-row__field' }, fieldLabel(change.field)),
        h(
          'div',
          { class: 'diff-row__values' },
          isNewPerson || !change.from
            ? h('span', { class: 'diff-row__to' }, change.to || '(empty)')
            : h(
                'span',
                {},
                h('span', { class: 'diff-row__from' }, change.from),
                h('span', { class: 'diff-row__arrow', 'aria-hidden': 'true' }, '→'),
                h('span', { class: 'diff-row__to' }, change.to || '(empty)'),
              ),
        ),
      ),
    );

    const approve = h(
      'button',
      {
        class: 'btn btn--gold btn--small',
        type: 'button',
        onclick: async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          try {
            await api.adminApprovePending(item.id);
            toast(isNewPerson ? 'Person added to the archive.' : 'Change approved and published.', { type: 'success' });
            await reload();
          } catch (error) {
            toast(error.message, { type: 'error' });
            button.disabled = false;
          }
        },
      },
      icon('check', { size: 15 }),
      isNewPerson ? 'Add this person' : 'Approve',
    );

    const discard = h(
      'button',
      {
        class: 'btn btn--ghost btn--small',
        type: 'button',
        onclick: async (event) => {
          const ok = await confirmDialog({
            title: 'Discard this change?',
            message: 'The proposal is deleted. The record stays exactly as it is on the site now.',
            confirmLabel: 'Discard',
            danger: true,
          });
          if (!ok) return;
          const button = event.currentTarget;
          button.disabled = true;
          try {
            await api.adminDiscardPending(item.id);
            toast('Change discarded.', { type: 'success' });
            await reload();
          } catch (error) {
            toast(error.message, { type: 'error' });
            button.disabled = false;
          }
        },
      },
      'Discard',
    );

    return h(
      'div',
      { class: 'card stack', style: { gap: '10px' } },
      h(
        'div',
        { class: 'toolbar', style: { justifyContent: 'space-between', alignItems: 'baseline' } },
        h(
          'div',
          {},
          h('h3', { style: { margin: 0 } }, title),
          h(
            'div',
            { class: 'tiny muted' },
            [
              isNewPerson ? 'New person' : 'Change to an existing record',
              item.submittedBy ? `sent by ${item.submittedBy}` : null,
              when(item.submittedAt),
            ]
              .filter(Boolean)
              .join(' · '),
          ),
        ),
        item.personId && !isNewPerson ? h('span', { class: 'badge badge--ghost' }, item.personId) : null,
      ),
      h('div', { class: 'diff-table' }, rows),
      item.note ? h('p', { class: 'small muted', style: { margin: 0 } }, `Note: ${item.note}`) : null,
      h('div', { class: 'toolbar' }, approve, discard),
    );
  }

  async function paint() {
    let payload;
    try {
      payload = await api.adminPending();
    } catch (error) {
      wrap.replaceChildren(h('span', { class: 'field-error' }, error.message));
      return;
    }
    if (!payload.enabled) {
      wrap.replaceChildren(
        h(
          'p',
          { class: 'muted' },
          'Approvals are not switched on for this site: family edits publish immediately. Set CONTRIBUTIONS_AUTO_VERIFY=false to hold them here first.',
        ),
      );
      return;
    }
    if (!payload.items.length) {
      wrap.replaceChildren(
        h(
          'div',
          { class: 'album-empty' },
          h('div', { class: 'album-empty__mark' }, icon('check', { size: 24 })),
          h('h2', {}, 'Nothing waiting'),
          h('p', { class: 'muted' }, 'When a relative sends a change, it appears here for you to approve — nothing reaches the site until you do.'),
        ),
      );
      return;
    }
    wrap.replaceChildren(
      h(
        'p',
        { class: 'small muted', style: { margin: 0 } },
        `${payload.count} ${payload.count === 1 ? 'change is' : 'changes are'} waiting. The site still shows the current records.`,
      ),
      ...payload.items.map(proposalCard),
    );
  }

  paint();

  return [
    h(
      'div',
      { class: 'card stack' },
      h('h3', {}, 'Waiting for your approval'),
      h(
        'p',
        { class: 'small muted', style: { margin: 0 } },
        'Relatives edit with the family code; their changes wait here instead of going live. Approve to publish, or discard to leave the record as it is.',
      ),
    ),
    wrap,
  ];
}

function panelFor(tab, data, reload) {
  if (tab === 'overview') return overviewPanel(data);
  if (tab === 'records') return recordsPanel(data, reload);
  if (tab === 'issues') return issuesPanel(data);
  if (tab === 'duplicates') return duplicatesPanel(data, reload);
  if (tab === 'approvals') return approvalsPanel(data, reload);
  if (tab === 'media') return mediaPanel(reload);
  if (tab === 'pages') return pagesPanel();
  if (tab === 'setup') return setupPanel(data, reload);
  return [];
}

/**
 * Admin → Pages: every heading, sentence and notice the site shows, in one
 * screen, grouped by the page it appears on.
 *
 * Saving publishes immediately — the administrator is the approver, and a
 * two-step publish for your own wording would be friction with no protection.
 * An emptied box means "use the built-in wording", which is also the undo.
 */
function pagesPanel() {
  const host = h('div', { class: 'stack' }, spinner('Reading the page text…'));
  const status = h('p', { class: 'small muted', style: { margin: 0 } }, '');

  (async () => {
    let payload;
    try {
      payload = await api.adminContent();
    } catch (error) {
      host.replaceChildren(
        callout({
          type: 'warn',
          title: 'The page text could not be read',
          children: h('p', { class: 'small', style: { margin: 0 } }, error.message),
        }),
      );
      return;
    }

    const inputs = new Map();
    const groups = (payload.groups || []).map((group) =>
      h(
        'div',
        { class: 'card stack', style: { gap: '10px' } },
        h('h3', { style: { margin: 0 } }, group.title),
        group.blurb ? h('p', { class: 'small muted', style: { margin: 0 } }, group.blurb) : null,
        ...group.fields.map((field) => {
          const value = payload.values?.[field.key] ?? '';
          const input = field.multiline
            ? h('textarea', {
                class: 'input',
                rows: 3,
                maxlength: field.maxLength || 4000,
                value,
                'aria-label': field.label,
              })
            : h('input', {
                class: 'input',
                type: 'text',
                maxlength: field.maxLength || 4000,
                value,
                'aria-label': field.label,
              });
          inputs.set(field.key, input);

          const restore = h(
            'button',
            {
              class: 'btn btn--ghost btn--small',
              type: 'button',
              title: 'Put back the wording the site was built with',
              onclick: () => {
                input.value = '';
                input.focus();
              },
            },
            'Use default',
          );

          return h(
            'div',
            { class: 'stack', style: { gap: '4px' } },
            h('label', { class: 'small', style: { fontWeight: '600' } }, field.label),
            field.help ? h('div', { class: 'small muted' }, field.help) : null,
            input,
            h('div', { class: 'toolbar', style: { marginTop: '2px' } }, restore),
          );
        }),
      ),
    );

    const save = h('button', { class: 'btn btn--gold', type: 'button' }, icon('check', { size: 16 }), 'Save and publish');
    save.addEventListener('click', async () => {
      save.disabled = true;
      status.textContent = 'Saving…';
      const values = {};
      for (const [key, input] of inputs) values[key] = String(input.value ?? '');
      try {
        const saved = await api.adminSaveContent(values);
        adoptContent(saved.values);
        status.textContent = `Saved. Everyone sees this now.${saved.updatedAt ? ` Last change: ${new Date(saved.updatedAt).toLocaleString()}.` : ''}`;
        toast('Page text published', { type: 'success' });
        // adoptContent has already updated the ticker, the header and the tab
        // title, which live outside this panel. Re-rendering the whole dashboard
        // would throw away what is being typed in the other fields.
      } catch (error) {
        status.textContent = '';
        toast(error.message, { type: 'error' });
      } finally {
        save.disabled = false;
      }
    });

    host.replaceChildren(
      callout({
        type: 'info',
        title: 'These are the words on the site',
        children: h(
          'p',
          { class: 'small', style: { margin: 0 } },
          'Change anything and click Save — it appears for every visitor straight away, with no redeploy. Empty a box to go back to the built-in wording. The scrolling notice stays visible on every page in both languages; you are changing its words, not whether it shows.',
        ),
      }),
      ...groups,
      h('div', { class: 'toolbar', style: { alignItems: 'center' } }, save, status),
      h(
        'p',
        { class: 'small muted', style: { margin: 0 } },
        `Kept in ${payload.backend === 'supabase' ? 'Supabase, so a deploy cannot reset it' : 'a file on this server'} — ${payload.overrides && Object.keys(payload.overrides).length} field(s) changed from the built-in wording.`,
      ),
    );
  })();

  return [h('div', { class: 'stack', style: { gap: '14px' } }, host)];
}

function overviewPanel(data) {
  const publicVisible = data.records.filter((record) => record.hiddenReason === null).length;
  const pending = data.records.filter((record) => record.status === 'pending').length;

  return [
    h(
      'div',
      { class: 'stat-grid', style: { margin: 0 } },
      statBlock(data.records.length, 'Total records'),
      statBlock(publicVisible, 'Visible publicly'),
      statBlock(pending, 'Awaiting verification'),
      statBlock(data.issueSummary.error, 'Blocking errors'),
      statBlock(data.issueSummary.warning, 'Warnings'),
    ),
    h(
      'div',
      { class: 'card stack' },
      h('h3', {}, 'Data source'),
      h(
        'dl',
        { class: 'detail-list' },
        h('dt', {}, 'Mode'),
        h('dd', {}, data.meta.mode === 'local' ? 'Local file on this server' : data.meta.mode === 'service-account' ? 'Google Sheets API (service account)' : 'Apps Script Web App'),
        h('dt', {}, 'Spreadsheet'),
        h('dd', {}, data.meta.spreadsheetId || '—'),
        h('dt', {}, 'Sheets found'),
        h('dd', {}, (data.meta.sheets || []).join(', ') || '—'),
        h('dt', {}, 'Last synced'),
        h('dd', {}, data.meta.lastSyncedAt ? new Date(data.meta.lastSyncedAt).toLocaleString() : '—'),
        h('dt', {}, 'Revision'),
        h('dd', {}, h('code', { class: 'tiny' }, data.meta.revision || '—')),
      ),
      data.meta.isLocalStore
        ? callout({
            type: 'info',
            title: 'Stored on this server',
            children: h(
              'p',
              { class: 'small muted', style: { margin: '4px 0 0' } },
              'Records live in a JSON file next to the application. Back it up regularly. Set SHEETS_MODE=service-account (or apps-script) to keep the archive in a Google Sheet instead.',
            ),
          })
        : null,
    ),
    h(
      'div',
      { class: 'card' },
      h('h3', {}, 'Privacy held back'),
      h(
        'p',
        { class: 'small muted' },
        `${data.records.length - publicVisible} records are not visible to public visitors. Reasons are shown on each record.`,
      ),
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'data' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Person'), h('th', {}, 'Reason'))),
          h(
            'tbody',
            {},
            data.records
              .filter((record) => record.hiddenReason)
              .slice(0, 8)
              .map((record) => h('tr', {}, h('td', {}, record.fullName), h('td', { class: 'small muted' }, record.hiddenReason))),
          ),
        ),
      ),
    ),
  ];
}

function recordsPanel(data, reload) {
  const searchInput = h('input', { class: 'input', type: 'search', placeholder: 'Search records…', 'aria-label': 'Search records' });
  const statusFilter = h(
    'select',
    { class: 'select', 'aria-label': 'Filter by status' },
    [['', 'All statuses'], ['pending', 'Pending'], ['verified', 'Verified'], ['rejected', 'Rejected']].map(([value, label]) =>
      h('option', { value }, label),
    ),
  );

  const tableBody = h('tbody', {});

  function draw() {
    const term = searchInput.value.trim().toLowerCase();
    const status = statusFilter.value;
    const rows = data.records.filter((record) => {
      if (status && record.status !== status) return false;
      if (!term) return true;
      return [record.fullName, record.personId, record.ancestralVillage, record.profession].filter(Boolean).join(' ').toLowerCase().includes(term);
    });

    if (!rows.length) {
      tableBody.replaceChildren(h('tr', {}, h('td', { colspan: '6', class: 'muted small' }, 'No records match.')));
      return;
    }

    tableBody.replaceChildren(
      ...rows.map((record) =>
        h(
          'tr',
          {},
          h(
            'td',
            {},
            h(
              'div',
              { style: { display: 'flex', gap: '10px', alignItems: 'center' } },
              avatar(record, { size: 'sm' }),
              h(
                'div',
                { style: { minWidth: '0' } },
                h('div', { style: { fontWeight: '600' } }, record.fullName),
                h('div', { class: 'tiny muted' }, record.personId),
              ),
            ),
          ),
          h('td', { class: 'small' }, generationLabel(record.generation ?? 0)),
          h('td', {}, statusBadge(record.status)),
          h('td', {}, visibilityBadge(record.effectiveVisibility)),
          h('td', { class: 'small' }, record.branch || '—'),
          h(
            'td',
            {},
            h(
              'div',
              { class: 'toolbar', style: { gap: '6px' } },
              data.capabilities.canVerify
                ? h(
                    'button',
                    {
                      class: 'btn btn--ghost btn--small',
                      onclick: () => setStatus(record.personId, record.status === 'verified' ? 'pending' : 'verified', reload),
                    },
                    record.status === 'verified' ? 'Unverify' : 'Verify',
                  )
                : null,
              data.capabilities.canEdit ? h('button', { class: 'btn btn--ghost btn--small', onclick: () => editPerson(record, data, reload) }, 'Edit') : null,
            ),
          ),
        ),
      ),
    );
  }

  searchInput.addEventListener('input', debounce(draw, 200));
  statusFilter.addEventListener('change', draw);

  const wrapper = h(
    'div',
    { class: 'stack' },
    h('div', { class: 'toolbar' }, h('div', { class: 'search-field' }, icon('search', { size: 16 }), searchInput), h('div', { class: 'field' }, statusFilter)),
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        { class: 'data' },
        h('thead', {}, h('tr', {}, ['Person', 'Generation', 'Status', 'Visibility', 'Branch', 'Actions'].map((label) => h('th', {}, label)))),
        tableBody,
      ),
    ),
  );

  draw();
  return wrapper;
}

async function setStatus(personId, status, reload) {
  try {
    await api.adminVerify(personId, status);
    toast(`Record ${status}.`, { type: 'success' });
    await reload();
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

const EDITABLE_FIELDS = [
  ['fullName', 'Full name', 'text'],
  ['dateOfBirth', 'Date of birth', 'text'],
  ['dateOfDeath', 'Date of death', 'text'],
  ['birthplace', 'Birthplace', 'text'],
  ['ancestralVillage', 'Ancestral village', 'text'],
  ['education', 'Education', 'text'],
  ['profession', 'Profession', 'text'],
  ['fatherId', 'Father (Person ID)', 'text'],
  ['motherId', 'Mother (Person ID)', 'text'],
  ['visibility', 'Privacy', 'select', ['public', 'family', 'private']],
  ['consentGiven', 'Consent to publish', 'checkbox'],
  ['status', 'Status', 'select', ['pending', 'verified', 'rejected']],
  ['biography', 'Biography', 'textarea'],
];

function editPerson(record, data, reload) {
  const inputs = new Map();

  const fields = EDITABLE_FIELDS.map(([field, label, type, options]) => {
    let input;
    const current = record[field] ?? '';

    if (type === 'select') {
      input = h(
        'select',
        { class: 'select' },
        options.map((option) => h('option', { value: option, selected: String(current).toLowerCase() === option ? true : null }, option)),
      );
    } else if (type === 'checkbox') {
      input = h('input', { type: 'checkbox', checked: current ? true : null, style: { width: '18px', height: '18px' } });
    } else if (type === 'textarea') {
      input = h('textarea', { class: 'textarea' }, current);
    } else {
      input = h('input', { class: 'input', type: 'text', value: current });
    }

    inputs.set(field, { input, type });
    return h('div', { class: 'field' }, h('label', {}, label), input);
  });

  const errorNode = h('p', { class: 'field-error', role: 'alert' });

  showModal({
    title: `Edit ${record.fullName}`,
    wide: true,
    body: h('div', { class: 'stack' }, h('p', { class: 'small muted' }, `Person ID ${record.personId} · sheet row ${(record.mergedRows || []).join(', ')}`), h('div', { style: { display: 'grid', gap: '12px', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' } }, fields), errorNode),
    actions: (dismiss) => [
      h('button', { class: 'btn btn--ghost btn--small', onclick: dismiss }, 'Cancel'),
      h(
        'button',
        {
          class: 'btn btn--small',
          onclick: async () => {
            const patch = {};
            for (const [field, { input, type }] of inputs) {
              const value = type === 'checkbox' ? input.checked : input.value;
              const original = record[field] ?? (type === 'checkbox' ? false : '');
              if (String(value) !== String(original)) patch[field] = value;
            }
            if (!Object.keys(patch).length) {
              dismiss();
              return;
            }
            try {
              await api.adminUpdate(record.personId, patch);
              toast('Saved to the family sheet.', { type: 'success' });
              dismiss();
              await reload();
            } catch (error) {
              errorNode.textContent = error.message;
            }
          },
        },
        'Save changes',
      ),
    ],
  });

  void data;
}

function issuesPanel(data) {
  const filters = h(
    'div',
    { class: 'toolbar' },
    ['all', 'error', 'warning', 'info'].map((level) =>
      h(
        'button',
        {
          class: 'btn btn--ghost btn--small',
          onclick: (event) => {
            for (const sibling of filters.querySelectorAll('button')) sibling.classList.remove('btn--gold');
            event.currentTarget.classList.add('btn--gold');
            list.replaceChildren(...renderIssueRows(data.issues.filter((issue) => level === 'all' || issue.level === level)));
          },
        },
        level === 'all' ? 'All' : level.charAt(0).toUpperCase() + level.slice(1),
      ),
    ),
  );

  const renderIssueRows = (issues) =>
    issues.length
      ? issues.map((issue) =>
          h(
            'div',
            { class: 'issue-row' },
            h('div', { class: 'issue-row__level' }, badge(issue.level, issue.level === 'error' ? 'rejected' : issue.level === 'warning' ? 'pending' : 'ghost')),
            h(
              'div',
              {},
              h('div', { class: 'issue-row__msg' }, issue.message),
              h('div', { class: 'issue-row__meta' }, [issue.personName, issue.personId ? `ID ${issue.personId}` : null, issue.rowNumber ? `row ${issue.rowNumber}` : null, issue.code].filter(Boolean).join(' · ')),
            ),
          ),
        )
      : [h('div', { class: 'issue-row' }, h('div', { class: 'issue-row__level' }, badge('ok', 'verified')), h('div', { class: 'issue-row__msg' }, 'No issues at this level.'))];

  const list = h('div', { class: 'card card--flush', style: { overflow: 'hidden' } }, ...renderIssueRows(data.issues));

  return [
    h('p', { class: 'small muted', style: { margin: 0 } }, `${data.issueSummary.error} errors, ${data.issueSummary.warning} warnings and ${data.issueSummary.info} notes across ${data.records.length} records.`),
    filters,
    list,
  ];
}

function duplicatesPanel(data, reload) {
  if (!data.duplicateCandidates.length) {
    return [
      callout({
        type: 'info',
        title: 'No duplicate candidates',
        children: h('p', { class: 'small muted', style: { margin: '4px 0 0' } }, 'People are only flagged when names match closely. Identical names are never merged automatically.'),
      }),
    ];
  }

  return data.duplicateCandidates.map((candidate) => {
    const selection = { primaryId: candidate.people[0].personId, duplicateId: candidate.people[1].personId };

    const mergeButton = h(
      'button',
      {
        class: 'btn btn--small',
        disabled: data.capabilities.canMerge ? null : true,
        onclick: async () => {
          const confirmed = await confirmDialog({
            title: 'Merge these records?',
            message: `All references pointing to the duplicate will be rewritten to the surviving record, and the duplicate row will be marked rejected. This writes to the Google Sheet.`,
            confirmLabel: 'Merge records',
            danger: true,
          });
          if (!confirmed) return;
          try {
            const result = await api.adminMerge(selection.primaryId, selection.duplicateId);
            toast(`Merged: ${result.rewrittenCells} cell(s) updated in the sheet.`, { type: 'success' });
            await reload();
          } catch (error) {
            toast(error.message, { type: 'error' });
          }
        },
      },
      'Merge selected into survivor',
    );

    return h(
      'div',
      { class: 'merge-pair' },
      h('div', { class: 'small' }, h('strong', {}, `Possible duplicate: ${candidate.name}`), h('div', { class: 'tiny muted' }, candidate.reason)),
      h(
        'div',
        {},
        candidate.people.map((person) =>
          h(
            'label',
            { style: { display: 'flex', gap: '10px', alignItems: 'center', padding: '6px 0' } },
            h('input', {
              type: 'radio',
              name: `primary-${candidate.name}`,
              checked: person.personId === selection.primaryId ? true : null,
              onchange: () => {
                selection.primaryId = person.personId;
                selection.duplicateId = candidate.people.find((p) => p.personId !== person.personId)?.personId;
              },
            }),
            h('span', { class: 'small' }, `${person.fullName} · ${person.personId} · born ${person.dateOfBirth || '—'} · father ${person.fatherName || '—'} · row ${person.rowNumber}`),
            h('span', { class: 'badge badge--ghost' }, 'survivor'),
          ),
        ),
      ),
      h('div', { class: 'toolbar' }, mergeButton),
    );
  });
}
/**
 * The family album an administrator fills in.
 *
 * Pictures are chosen in batches — a whole afternoon's photographs in one go —
 * and each row gets its own optional caption and year. Before a picture is sent
 * it is redrawn on a canvas at a screen-sized edge (1600px) and re-encoded as a
 * JPEG, so a 10 MB phone photograph travels as a few hundred kilobytes and the
 * Gallery page stays quick for relatives on a phone. Video is never re-encoded:
 * it is sent as it is, or refused with a readable reason if it is too big.
 *
 * Uploads are base64 in JSON, so there is no multipart dependency on the server.
 */
const MAX_IMAGE_EDGE = 1600;
const JPEG_QUALITY = 0.85;

function humanSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('That file could not be read.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Can this browser draw a picture at all? A canvas that refuses a 2D context
 * (an old browser, a test environment) must not stop an upload: the original
 * file is sent instead.
 */
function canDrawImages() {
  try {
    const canvas = document.createElement('canvas');
    return typeof canvas.getContext === 'function' && Boolean(canvas.getContext('2d'));
  } catch {
    return false;
  }
}

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    // A picture that never finishes decoding must not stall the queue: give it
    // a few seconds, then send the file as it is.
    const timer = setTimeout(() => {
      URL.revokeObjectURL(url);
      reject(new Error('That picture took too long to open.'));
    }, 8000);
    image.onload = () => {
      clearTimeout(timer);
      resolve({ image, url });
    };
    image.onerror = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      reject(new Error('That picture could not be opened.'));
    };
    image.src = url;
  });
}

/**
 * Shrink one picture to a screen-sized JPEG.
 *
 * Falls back to the original file whenever the browser cannot do the work
 * (no canvas, an animated GIF we must not flatten, an image smaller than the
 * limit already): a smaller file is a convenience, never a requirement.
 */
async function shrinkImage(file) {
  if (!/^image\//.test(file.type) || file.type === 'image/gif') return { blob: file, name: file.name };
  if (!canDrawImages()) return { blob: file, name: file.name };

  let handle;
  try {
    handle = await loadImageElement(file);
  } catch {
    return { blob: file, name: file.name };
  }

  try {
    const { image } = handle;
    const longest = Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height);
    if (!longest) return { blob: file, name: file.name };
    const scale = Math.min(1, MAX_IMAGE_EDGE / longest);
    // Already small enough to be sent untouched.
    if (scale === 1 && file.size <= 1024 * 1024) return { blob: file, name: file.name };

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((image.naturalWidth || image.width) * scale));
    canvas.height = Math.max(1, Math.round((image.naturalHeight || image.height) * scale));
    const context = canvas.getContext('2d');
    if (!context) return { blob: file, name: file.name };
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise((resolve) => {
      if (typeof canvas.toBlob !== 'function') return resolve(null);
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY);
    });
    if (!blob) return { blob: file, name: file.name };
    // Only keep the re-encode when it actually helps.
    if (blob.size >= file.size) return { blob: file, name: file.name };
    return { blob, name: file.name.replace(/\.[^.]+$/, '') + '.jpg' };
  } finally {
    if (handle?.url) URL.revokeObjectURL(handle.url);
  }
}

function mediaPanel(reload) {
  const listWrap = h('div', { class: 'stack', style: { gap: '10px' } }, h('span', { class: 'small muted' }, 'Loading the gallery…'));
  const queueWrap = h('div', { class: 'upload-queue' });
  const status = h('div', { class: 'small muted', role: 'status' }, '');
  const counter = h('div', { class: 'small muted', role: 'status' }, '');
  const uploadButton = h('button', { class: 'btn btn--gold btn--small', type: 'button', disabled: true }, icon('upload', { size: 15 }), 'Upload all');
  const clearButton = h('button', { class: 'btn btn--ghost btn--small', type: 'button', hidden: true }, 'Clear finished');
  const fileInput = h('input', {
    type: 'file',
    accept: 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm',
    multiple: true,
    class: 'visually-hidden',
    'aria-label': 'Photographs or video',
  });

  /** Files chosen but not yet sent. */
  let staged = [];
  let limitBytes = 8 * 1024 * 1024;
  let running = false;
  let sequence = 0;

  const dropZone = h(
    'div',
    { class: 'upload-drop', role: 'button', tabindex: '0', 'aria-label': 'Choose photographs or video' },
    icon('upload', { size: 22 }),
    h('div', { class: 'upload-drop__title' }, 'Drop photographs here, or click to choose'),
    h('div', { class: 'small muted' }, 'JPG, PNG, WebP, GIF · MP4, WebM · many files at once'),
  );

  function openPicker() {
    if (!running) fileInput.click();
  }

  dropZone.addEventListener('click', openPicker);
  dropZone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openPicker();
    }
  });
  dropZone.addEventListener('dragover', (event) => {
    event.preventDefault();
    dropZone.classList.add('is-over');
  });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('is-over'));
  dropZone.addEventListener('drop', (event) => {
    event.preventDefault();
    dropZone.classList.remove('is-over');
    if (!running) addFiles(event.dataTransfer?.files);
  });
  fileInput.addEventListener('change', () => {
    addFiles(fileInput.files);
    fileInput.value = '';
  });

  function addFiles(list) {
    const files = [...(list || [])];
    if (!files.length) return;
    for (const file of files) {
      const entry = {
        id: `q${sequence++}`,
        file,
        caption: '',
        year: '',
        state: 'ready',
        message: '',
        thumb: null,
        saved: false,
      };
      try {
        entry.thumb = URL.createObjectURL(file);
      } catch {
        entry.thumb = null;
      }
      staged.push(entry);
    }
    status.textContent = '';
    paintQueue();
  }

  function removeStaged(id) {
    const entry = staged.find((candidate) => candidate.id === id);
    if (entry?.thumb) URL.revokeObjectURL(entry.thumb);
    staged = staged.filter((candidate) => candidate.id !== id);
    paintQueue();
  }

  function paintQueue() {
    const pending = staged.filter((entry) => entry.state === 'ready' || entry.state === 'failed');
    uploadButton.disabled = running || !pending.length;
    clearButton.hidden = !staged.some((entry) => entry.saved);
    counter.textContent = staged.length
      ? `${staged.length} chosen${staged.some((entry) => entry.saved) ? `, ${staged.filter((entry) => entry.saved).length} uploaded` : ''}`
      : '';

    queueWrap.replaceChildren(
      ...staged.map((entry) => {
        const row = h(
          'div',
          { class: `upload-row is-${entry.state}` },
          entry.thumb
            ? h('img', { class: 'upload-row__thumb', src: entry.thumb, alt: '' })
            : h('div', { class: 'upload-row__thumb upload-row__thumb--blank' }, icon('image', { size: 16 })),
          h(
            'div',
            { class: 'upload-row__body' },
            h(
              'div',
              { class: 'upload-row__name' },
              entry.file.name,
              h('span', { class: 'small muted' }, ` ${humanSize(entry.file.size)}`),
            ),
            h(
              'div',
              { class: 'upload-row__fields' },
              h('input', {
                class: 'input',
                type: 'text',
                placeholder: 'Caption (optional)',
                maxLength: 200,
                value: entry.caption,
                disabled: running || entry.saved,
                'aria-label': `Caption for ${entry.file.name}`,
                oninput: (event) => {
                  entry.caption = event.target.value;
                },
              }),
              h('input', {
                class: 'input',
                type: 'text',
                placeholder: 'Year',
                maxLength: 20,
                value: entry.year,
                disabled: running || entry.saved,
                'aria-label': `Year for ${entry.file.name}`,
                oninput: (event) => {
                  entry.year = event.target.value;
                },
              }),
            ),
            entry.state === 'failed' && entry.message ? h('div', { class: 'field-error' }, entry.message) : null,
            entry.state === 'done' ? h('div', { class: 'small muted' }, 'Saved to the gallery') : null,
          ),
          h(
            'div',
            { class: 'upload-row__actions' },
            entry.saved
              ? h('span', { class: 'upload-row__tick', 'aria-hidden': 'true' }, icon('check', { size: 16 }))
              : h(
                  'button',
                  {
                    class: 'btn btn--ghost btn--small',
                    type: 'button',
                    disabled: running,
                    onclick: () => removeStaged(entry.id),
                  },
                  'Remove',
                ),
          ),
        );
        return row;
      }),
    );
  }

  async function uploadOne(entry) {
    entry.state = 'working';
    entry.message = '';
    paintQueue();

    let prepared = { blob: entry.file, name: entry.file.name };
    if (/^image\//.test(entry.file.type)) prepared = await shrinkImage(entry.file);

    if (prepared.blob.size > limitBytes) {
      entry.state = 'failed';
      entry.message = `That file is ${humanSize(prepared.blob.size)}; the limit is ${humanSize(limitBytes)}.`;
      paintQueue();
      return false;
    }

    const data = await readAsDataUrl(prepared.blob);
    try {
      await api.adminAddMedia({
        filename: prepared.name,
        mimeType: prepared.blob.type || entry.file.type,
        data,
        caption: entry.caption,
        year: entry.year,
      });
      entry.state = 'done';
      entry.saved = true;
      return true;
    } catch (error) {
      entry.state = 'failed';
      entry.message = error.message;
      return false;
    } finally {
      paintQueue();
    }
  }

  uploadButton.addEventListener('click', async () => {
    const pending = staged.filter((entry) => entry.state === 'ready' || entry.state === 'failed');
    if (!pending.length || running) return;

    running = true;
    uploadButton.disabled = true;
    let done = 0;
    let failed = 0;
    try {
      for (const [index, entry] of pending.entries()) {
        status.textContent = `Uploading ${index + 1} of ${pending.length}: ${entry.file.name}`;
        const ok = await uploadOne(entry);
        if (ok) done += 1;
        else failed += 1;
      }
    } finally {
      running = false;
      status.textContent = failed
        ? `${done} uploaded, ${failed} could not be added — the reason is beside each one.`
        : `${done} uploaded.`;
      paintQueue();
      await paintList();
    }

    if (done) {
      toast(`${done} ${done === 1 ? 'picture' : 'pictures'} added to the album.`, { type: 'success' });
      await reload();
    }
  });

  clearButton.addEventListener('click', () => {
    for (const entry of staged) if (entry.saved && entry.thumb) URL.revokeObjectURL(entry.thumb);
    staged = staged.filter((entry) => !entry.saved);
    paintQueue();
  });

  async function paintList() {
    let payload;
    try {
      payload = await api.media();
    } catch (error) {
      listWrap.replaceChildren(h('span', { class: 'field-error' }, error.message));
      return;
    }
    if (typeof payload.maxBytes === 'number') limitBytes = payload.maxBytes;
    if (!payload.items.length) {
      listWrap.replaceChildren(h('span', { class: 'small muted' }, 'Nothing in the album yet. The Gallery page shows its own “no photographs yet” message until you add one.'));
      return;
    }
    listWrap.replaceChildren(
      ...payload.items.map((item) =>
        h(
          'div',
          { class: 'upload-row' },
          item.kind === 'video'
            ? h('div', { class: 'upload-row__thumb upload-row__thumb--blank' }, 'Video')
            : h('img', { src: item.url, alt: '', class: 'upload-row__thumb' }),
          h(
            'div',
            { class: 'upload-row__body' },
            h('div', { class: 'upload-row__name' }, item.caption || '(no caption)'),
            h('div', { class: 'tiny muted' }, [item.year, item.kind === 'video' ? 'video' : 'photo'].filter(Boolean).join(' · ')),
          ),
          h(
            'button',
            {
              class: 'btn btn--ghost btn--small',
              type: 'button',
              onclick: async (event) => {
                const button = event.currentTarget;
                const ok = await confirmDialog({
                  title: 'Remove from the album?',
                  message: 'The photograph or video is deleted from this server. The family records are not touched.',
                  confirmLabel: 'Remove',
                  danger: true,
                });
                if (!ok) return;
                button.disabled = true;
                try {
                  await api.adminRemoveMedia(item.id);
                  toast('Removed from the album.', { type: 'success' });
                  await paintList();
                  await reload();
                } catch (error) {
                  toast(error.message, { type: 'error' });
                  button.disabled = false;
                }
              },
            },
            'Remove',
          ),
        ),
      ),
    );
  }

  paintList();
  paintQueue();

  return [
    h(
      'div',
      { class: 'card stack' },
      h('h3', {}, 'Add photographs and video'),
      h(
        'p',
        { class: 'small muted', style: { margin: 0 } },
        'These appear on the Gallery page — the front page of the site — for everyone who visits. Big photographs are shrunk to a screen size before they are sent, so uploading from a phone is quick. Video is uploaded as it is.',
      ),
      dropZone,
      fileInput,
      queueWrap,
      h('div', { class: 'toolbar', style: { alignItems: 'center' } }, uploadButton, clearButton, counter),
      status,
    ),
    h('div', { class: 'card stack' }, h('h3', {}, 'In the album'), listWrap),
  ];
}


/**
 * The one screen that answers "where does my family's information actually
 * live?" — including the answer nobody wants: on a disk the host throws away.
 */
function storageCard(storage) {
  if (!storage) return null;

  const verdict = (entry, label) =>
    h(
      'div',
      { style: { marginBottom: '6px' } },
      h('span', { class: 'small muted' }, `${label}: `),
      h('span', { class: 'small' }, entry?.where || 'not configured'),
      h(
        'span',
        { class: `badge ${entry?.safe ? 'badge--ok' : 'badge--warn'}`, style: { marginLeft: '8px' } },
        entry?.safe ? 'survives a redeploy' : 'erased on redeploy',
      ),
    );

  return h(
    'div',
    { class: 'card stack', style: { borderColor: storage.perishable ? 'rgba(156, 74, 74, 0.35)' : null } },
    h('h3', {}, 'Where the records are stored'),
    h(
      'p',
      { class: 'small', style: { margin: 0 } },
      storage.perishable ? storage.headline : 'Nothing to fix — this archive is stored somewhere a deploy cannot erase.',
    ),
    verdict(storage.records, 'Family records'),
    verdict(storage.photos, 'Photographs'),
    verdict(storage.approvals, 'Waiting approvals'),
    connectionCheck(),
    storage.perishable
      ? h(
          'p',
          { class: 'small muted', style: { margin: '8px 0 0' } },
          'The warning at the top of this dashboard repeats until this is fixed. Ask for “attach a persistent disk” if you would rather not change how the site stores records.',
        )
      : null,
  );
}

/**
 * "Is the database actually reachable, and if not, why?"
 *
 * The site has one sentence for every refusal from Supabase, which is how a
 * correct key and a missing table end up looking identical. This asks the
 * project directly and prints its own answer, so a screenshot of this card is
 * enough to diagnose it — no terminal, no log hunting.
 */
function connectionCheck() {
  const out = h('div', { style: { marginTop: '10px' } });
  const button = h(
    'button',
    { class: 'btn btn--ghost btn--small', type: 'button' },
    icon('sync', { size: 15 }),
    'Test the connection',
  );

  button.addEventListener('click', async () => {
    button.disabled = true;
    out.replaceChildren(h('p', { class: 'small muted' }, 'Asking Supabase…'));
    try {
      out.replaceChildren(connectionReport(await api.adminSupabaseCheck()));
    } catch (error) {
      out.replaceChildren(h('p', { class: 'small' }, `The check could not run: ${error.message}`));
    } finally {
      button.disabled = false;
    }
  });

  return h('div', {}, h('div', { class: 'toolbar', style: { marginTop: '4px' } }, button), out);
}

/** The report, as words rather than a JSON dump. Never renders the key itself. */
function connectionReport(report) {
  const keyWords = {
    missing: 'no key set',
    secret: 'a secret key (sb_secret_…)',
    'legacy-jwt': 'a legacy service_role key (eyJ…)',
    publishable: 'a publishable key — this one cannot be used by the server',
    'unknown-sb': 'an unrecognised sb_ key',
    unknown: 'a key in no format this site knows',
  };

  const keyText = `${keyWords[report.key?.shape] || 'unknown'}, ${report.key?.length || 0} characters`;
  const healthy = report.verdict === 'ok';

  const row = (check) =>
    h(
      'div',
      { style: { marginBottom: '6px' } },
      h('span', { class: 'small muted' }, `${check.label}: `),
      h('span', { class: 'small' }, check.status ? `HTTP ${check.status}` : 'no answer'),
      h(
        'span',
        { class: `badge ${check.ok ? 'badge--ok' : 'badge--warn'}`, style: { marginLeft: '8px' } },
        check.ok ? 'works' : check.verdict.replace(/-/g, ' '),
      ),
      check.message ? h('div', { class: 'small muted' }, `Supabase said: ${check.message}`) : null,
      check.hint ? h('div', { class: 'small muted' }, `Hint: ${check.hint}`) : null,
    );

  return h(
    'div',
    { class: 'card stack', style: { background: 'var(--surface-2, transparent)' } },
    h(
      'p',
      { style: { margin: 0 } },
      h('span', { class: `badge ${healthy ? 'badge--ok' : 'badge--warn'}` }, healthy ? 'connected' : 'not connected'),
      h('span', { class: 'small muted', style: { marginLeft: '8px' } }, `Project: ${report.url?.projectRef || 'unknown'}`),
    ),
    h('p', { class: 'small', style: { margin: '4px 0' } }, `Key in use: ${keyText}.`),
    ...(report.checks || []).map(row),
    h('p', { class: 'small', style: { margin: '6px 0 0', maxWidth: '70ch' } }, report.advice || ''),
  );
}

function setupPanel(data, reload) {
  const backupStatus = h('div', { class: 'small muted' }, 'Checking backup settings…');
  const backupButton = h(
    'button',
    { class: 'btn btn--ghost btn--small', type: 'button', disabled: true },
    icon('sync', { size: 15 }),
    'Back up to GitHub',
  );

  (async () => {
    let status = null;
    try {
      status = await api.adminBackupStatus();
    } catch {
      status = null;
    }
    if (!status) {
      backupStatus.textContent = 'Backup status is unavailable.';
      return;
    }
    if (!status.configured) {
      backupStatus.replaceChildren(
        h('p', { style: { margin: '0 0 6px' } }, 'A copy of the archive can be committed to a GitHub repository after every change. It is not configured yet.'),
        h(
          'p',
          { style: { margin: 0 } },
          'Set GITHUB_BACKUP_REPO=owner/repository and GITHUB_BACKUP_TOKEN on the server (the token needs Contents: read and write), then restart. Use a PRIVATE repository — the backup contains contact details.',
        ),
      );
      return;
    }

    backupButton.disabled = false;
    backupButton.onclick = async () => {
      backupButton.disabled = true;
      try {
        const result = await api.adminBackupGithub();
        toast('Archive committed to GitHub.', { type: 'success' });
        backupStatus.replaceChildren(
          h('p', { style: { margin: 0 } }, `Last backup: ${new Date(result.createdAt).toLocaleString()} · `, h('a', { href: result.commitUrl, target: '_blank', rel: 'noopener' }, 'view the commit')),
        );
      } catch (error) {
        toast(error.message, { type: 'error', timeout: 9000 });
        backupButton.disabled = false;
      }
    };

    backupStatus.replaceChildren(
      h('p', { style: { margin: '0 0 4px' } }, `Repository: ${status.repo} · branch ${status.branch} · file ${status.path}`),
      h('p', { style: { margin: 0 } }, status.autoBackup ? 'Automatic backup is on: changes are committed shortly after they are saved.' : 'Automatic backup is off — use the button to take a backup when you want one.'),
      status.lastBackupAt ? h('p', { style: { margin: '4px 0 0' } }, `Last backup: ${new Date(status.lastBackupAt).toLocaleString()}`) : null,
      status.lastError ? h('p', { class: 'field-error', style: { margin: '4px 0 0' } }, status.lastError) : null,
    );
  })();

  // ---- import an archive ---------------------------------------------------
  // A fresh deployment starts with an empty archive and hosting platforms
  // without a shell cannot run `npm run restore`, so the file is uploaded here.
  const importName = h('span', { class: 'small muted' }, 'No file chosen yet.');
  const importPreview = h('div', { class: 'small muted', role: 'status' }, '');
  const importButton = h('button', { class: 'btn btn--small', type: 'button', disabled: true }, icon('upload', { size: 15 }), 'Import this file');
  let pendingArchive = null;

  const fileInput = h('input', {
    type: 'file',
    accept: '.json,application/json',
    class: 'input',
    'aria-label': 'Archive file to import',
    onchange: async (event) => {
      const file = event.target.files?.[0];
      pendingArchive = null;
      importButton.disabled = true;
      importPreview.replaceChildren();
      if (!file) {
        importName.textContent = 'No file chosen yet.';
        return;
      }
      importName.textContent = file.name;
      let parsed;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        importPreview.replaceChildren(h('span', { class: 'field-error' }, 'That file is not valid JSON. Use the file from “Download JSON backup”.'));
        return;
      }
      const people = parsed?.people;
      const relationships = parsed?.relationships;
      if (!people || !Array.isArray(people.headers) || !Array.isArray(people.rows)) {
        importPreview.replaceChildren(h('span', { class: 'field-error' }, 'That file has no “people” table with headers and rows — it is not an archive this site wrote.'));
        return;
      }
      if (!people.rows.length) {
        importPreview.replaceChildren(h('span', { class: 'field-error' }, 'That file holds no people, so importing it would empty the archive. Nothing will be changed.'));
        return;
      }
      pendingArchive = parsed;
      importButton.disabled = false;
      importPreview.replaceChildren(
        h('span', {}, `Ready to import ${people.rows.length} people and ${relationships?.rows?.length ?? 0} relationship rows.`),
      );
    },
  });

  importButton.onclick = async () => {
    if (!pendingArchive) return;
    const ok = await confirmDialog({
      title: 'Replace the archive on this server?',
      message: 'Everyone with the family code will see the imported records instead of the current ones. A copy of the current file is kept beside it, so this can be undone on the server.',
      confirmLabel: 'Import',
    });
    if (!ok) return;
    importButton.disabled = true;
    try {
      const result = await api.adminImport(pendingArchive);
      toast(`Imported ${result.people} people.`, { type: 'success' });
      importPreview.replaceChildren(
        h('span', {}, `Imported ${result.people} people and ${result.relationships} relationship rows.`),
        result.backupFile ? h('span', { class: 'tiny muted' }, ` The previous file is ${result.backupFile}.`) : null,
      );
      pendingArchive = null;
      await reload();
    } catch (error) {
      importPreview.replaceChildren(h('span', { class: 'field-error' }, error.message));
      importButton.disabled = false;
    }
  };

  const importCard = h(
    'div',
    { class: 'card stack' },
    h('h3', {}, 'Import an archive'),
    h(
      'p',
      { class: 'small muted', style: { margin: 0 } },
      'A new server starts with an empty archive. Upload a backup — the file from “Download JSON backup”, from `npm run backup`, or from the family’s Drive — to load the records in one go. This is how a host without a terminal gets its families back.',
    ),
    h('div', { class: 'field' }, h('label', {}, 'Archive file (.json)'), fileInput, importName),
    h('div', { class: 'toolbar' }, importButton),
    importPreview,
  );

  return [
    storageCard(data.storage),
    h(
      'div',
      { class: 'card stack' },
      h('h3', {}, 'Backups'),
      h('p', { class: 'small muted', style: { margin: 0 } }, 'Your records live on this server. Download a copy, or keep one in version control.'),
      h(
        'div',
        { class: 'toolbar' },
        h('a', { class: 'btn btn--ghost btn--small', href: '/api/admin/export' }, icon('link', { size: 15 }), 'Download JSON backup'),
        backupButton,
      ),
      backupStatus,
    ),
    importCard,
    h(
      'div',
      { class: 'card stack' },
      h('h3', {}, 'Detected sheet columns'),
      h('p', { class: 'small muted' }, 'These are the headers found in the People sheet, in order. Unknown columns are preserved but not displayed.'),
      h('div', { class: 'relation-links' }, (data.headers || []).map((header) => h('span', { class: 'person-chip person-chip--muted' }, header || '(blank)'))),
    ),
    h(
      'div',
      { class: 'card stack' },
      h('h3', {}, 'Capabilities'),
      h(
        'dl',
        { class: 'detail-list' },
        h('dt', {}, 'Write-back'),
        h('dd', {}, data.capabilities.writeBack ? 'Enabled' : 'Disabled'),
        h('dt', {}, 'Verify / edit'),
        h('dd', {}, data.capabilities.canVerify ? 'Available' : 'Unavailable'),
        h('dt', {}, 'Merge duplicates'),
        h('dd', {}, data.capabilities.canMerge ? 'Available' : 'Unavailable'),
      ),
    ),
    callout({
      type: 'info',
      title: 'Where these records live',
      children: h(
        'div',
        { class: 'small muted' },
        h('p', { style: { margin: '4px 0 6px' } }, `Storage: ${data.meta.mode === 'local' ? 'a JSON file on this server (data/family.json)' : data.meta.mode}. Everyone with the family access code edits through the Update info page; changes appear immediately.`),
        h('p', { style: { margin: 0 } }, 'The code itself lives in GitHub; the records do not, unless you switch the backup above on.'),
      ),
    }),
  ];
}
