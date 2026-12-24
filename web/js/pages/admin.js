import { api } from '../api.js';
import { applySession, loadSession, rememberMeta, state } from '../state.js';
import { h, spinner, errorState, pageTitle, icon, avatar, badge, toast, showModal, confirmDialog, statusBadge, visibilityBadge, debounce, openInNewTabHint, isEmbedded } from '../ui.js';
import { sectionHead, statBlock, callout, generationLabel } from '../components/cards.js';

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

  const panel = h('div', { class: 'admin-panel' });
  const nav = h('nav', { class: 'admin-nav', 'aria-label': 'Admin sections' });

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'records', label: 'Records', count: data.records.length },
    { id: 'issues', label: 'Issues', count: data.issues.filter((issue) => issue.level !== 'info').length },
    { id: 'duplicates', label: 'Duplicates', count: data.duplicateCandidates.length },
    { id: 'media', label: 'Media' },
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

  main.replaceChildren(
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
  );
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

function panelFor(tab, data, reload) {
  if (tab === 'overview') return overviewPanel(data);
  if (tab === 'records') return recordsPanel(data, reload);
  if (tab === 'issues') return issuesPanel(data);
  if (tab === 'duplicates') return duplicatesPanel(data, reload);
  if (tab === 'media') return mediaPanel(reload);
  if (tab === 'setup') return setupPanel(data, reload);
  return [];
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
 * The gallery an administrator curates for the overview page.
 *
 * Files are read in the browser and posted as base64, so there is no multipart
 * dependency on the server. The list is refreshed from the API after every
 * change, which is also how the page proves the upload really landed.
 */
function mediaPanel(reload) {
  const listWrap = h('div', { class: 'stack', style: { gap: '10px' } }, h('span', { class: 'small muted' }, 'Loading the gallery…'));
  const status = h('div', { class: 'small muted', role: 'status' }, '');
  const uploadButton = h('button', { class: 'btn btn--gold btn--small', type: 'button', disabled: true }, icon('upload', { size: 15 }), 'Add to the gallery');
  const fileInput = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm', class: 'input', 'aria-label': 'Photo or video' });
  const captionInput = h('input', { type: 'text', class: 'input', maxLength: 200, placeholder: 'e.g. The old house at Pasarma', 'aria-label': 'Caption' });
  const yearInput = h('input', { type: 'text', class: 'input', maxLength: 20, placeholder: 'e.g. 1974', 'aria-label': 'Year', style: { maxWidth: '120px' } });
  let chosen = null;

  function readAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('That file could not be read.'));
      reader.readAsDataURL(file);
    });
  }

  fileInput.addEventListener('change', () => {
    chosen = fileInput.files?.[0] || null;
    uploadButton.disabled = !chosen;
    status.textContent = chosen ? `${chosen.name} · ${(chosen.size / 1024 / 1024).toFixed(1)} MB` : '';
  });

  async function paintList() {
    let payload;
    try {
      payload = await api.media();
    } catch (error) {
      listWrap.replaceChildren(h('span', { class: 'field-error' }, error.message));
      return;
    }
    if (!payload.items.length) {
      listWrap.replaceChildren(h('span', { class: 'small muted' }, 'Nothing in the gallery yet. The overview page shows nothing until you add a photo.'));
      return;
    }
    listWrap.replaceChildren(
      ...payload.items.map((item) =>
        h(
          'div',
          { class: 'toolbar', style: { gap: '12px', alignItems: 'center', justifyContent: 'space-between' } },
          h(
            'div',
            { style: { display: 'flex', gap: '12px', alignItems: 'center', minWidth: 0 } },
            item.kind === 'video'
              ? h('span', { class: 'person-chip' }, 'Video')
              : h('img', { src: item.url, alt: '', width: '64', height: '48', style: { objectFit: 'cover', borderRadius: '6px' } }),
            h(
              'div',
              { style: { minWidth: 0 } },
              h('div', { style: { fontWeight: 600 } }, item.caption || '(no caption)'),
              h('div', { class: 'tiny muted' }, [item.year, item.kind === 'video' ? 'video' : 'photo'].filter(Boolean).join(' · ')),
            ),
          ),
          h(
            'button',
            {
              class: 'btn btn--ghost btn--small',
              type: 'button',
              onclick: async (event) => {
                const button = event.currentTarget;
                const ok = await confirmDialog({
                  title: 'Remove from the gallery?',
                  message: 'The photo or video is deleted from this server. The family records are not touched.',
                  confirmLabel: 'Remove',
                  danger: true,
                });
                if (!ok) return;
                button.disabled = true;
                try {
                  await api.adminRemoveMedia(item.id);
                  toast('Removed from the gallery.', { type: 'success' });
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

  uploadButton.onclick = async () => {
    if (!chosen) return;
    uploadButton.disabled = true;
    status.textContent = 'Uploading…';
    try {
      const data = await readAsBase64(chosen);
      await api.adminAddMedia({
        filename: chosen.name,
        mimeType: chosen.type,
        data,
        caption: captionInput.value,
        year: yearInput.value,
      });
      toast('Added to the gallery.', { type: 'success' });
      chosen = null;
      fileInput.value = '';
      captionInput.value = '';
      yearInput.value = '';
      status.textContent = '';
      await paintList();
    } catch (error) {
      status.textContent = '';
      toast(error.message, { type: 'error', timeout: 9000 });
      uploadButton.disabled = false;
    }
  };

  paintList();

  return [
    h(
      'div',
      { class: 'card stack' },
      h('h3', {}, 'Photos and a video for the overview page'),
      h(
        'p',
        { class: 'small muted', style: { margin: 0 } },
        'These appear on the home page under “From the family album”, for everyone who visits. JPG, PNG, WebP, GIF, MP4 or WebM. The files are stored on this server next to the archive — include them in your backups.',
      ),
      h('div', { class: 'field' }, h('label', {}, 'File'), fileInput),
      h(
        'div',
        { class: 'field-row', style: { display: 'flex', gap: '12px', flexWrap: 'wrap' } },
        h('div', { class: 'field', style: { flex: '1 1 260px' } }, h('label', {}, 'Caption'), captionInput),
        h('div', { class: 'field' }, h('label', {}, 'Year'), yearInput),
      ),
      h('div', { class: 'toolbar' }, uploadButton),
      status,
    ),
    h('div', { class: 'card stack' }, h('h3', {}, 'In the gallery'), listWrap),
  ];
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
