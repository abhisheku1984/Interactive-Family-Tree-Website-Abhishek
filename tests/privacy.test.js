import test from 'node:test';
import assert from 'node:assert/strict';
import { canView, effectiveVisibility, projectPerson, projectReference, hiddenReason, isLiving } from '../src/server/data/privacy.js';
import { buildGraph } from '../src/server/data/graph.js';
import { person } from './helpers.js';

const graph = buildGraph([person({ personId: 'A', fullName: 'Asha' })], []);

test('public records are visible to everyone', () => {
  const record = person({ visibility: 'public', dateOfDeath: '2001', isDeceased: true });
  assert.equal(canView(record, 'public'), true);
  assert.equal(canView(record, 'family'), true);
  assert.equal(canView(record, 'admin'), true);
});

test('family-only records are hidden from visitors', () => {
  const record = person({ visibility: 'family', dateOfDeath: '2001', isDeceased: true });
  assert.equal(canView(record, 'public'), false);
  assert.equal(canView(record, 'family'), true);
});

test('private records are visible only to administrators', () => {
  const record = person({ visibility: 'private' });
  assert.equal(canView(record, 'public'), false);
  assert.equal(canView(record, 'family'), false);
  assert.equal(canView(record, 'admin'), true);
});

test('a living person without consent is not published publicly', () => {
  const record = person({ visibility: 'public', consentGiven: false, dateOfBirth: '1970-01-01' });
  assert.equal(isLiving(record), true);
  assert.equal(canView(record, 'public'), false);
  assert.equal(effectiveVisibility(record), 'private');
  assert.match(hiddenReason(record), /consent/i);
  // The family archive still shows its own members.
  assert.equal(canView(record, 'family'), true);
});

test('a deceased person does not need consent', () => {
  const record = person({ visibility: 'public', consentGiven: false, dateOfDeath: '1990', isDeceased: true });
  assert.equal(canView(record, 'public'), true);
});

test('rejected records disappear from every non-admin view', () => {
  const record = person({ status: 'rejected', visibility: 'public', dateOfDeath: '1990', isDeceased: true });
  assert.equal(canView(record, 'public'), false);
  assert.equal(canView(record, 'family'), false);
  assert.equal(canView(record, 'admin'), true);
});

test('public projection omits contact details and exact living dates', () => {
  const record = person({ personId: 'A', fullName: 'Living Person', dateOfBirth: '1970-06-01', email: 'a@example.com', phone: '123' });
  const projected = projectPerson(record, 'public', graph);
  assert.equal(projected.email, undefined);
  assert.equal(projected.phone, undefined);
  assert.equal(projected.dateOfBirth, '');
  assert.equal(projected.yearBorn, 1970);
  assert.equal(projected.restricted.exactDates, true);
});

test('family projection includes contact details', () => {
  const record = person({ personId: 'A', fullName: 'Living Person', email: 'a@example.com', phone: '123' });
  const projected = projectPerson(record, 'family', graph);
  assert.equal(projected.email, 'a@example.com');
  assert.equal(projected.phone, '123');
});

test('references to hidden people are masked, not leaked', () => {
  const record = person({ personId: 'S', fullName: 'Secret Person', visibility: 'private' });
  const projected = projectReference(record, 'public');
  assert.equal(projected.hidden, true);
  assert.equal(projected.fullName, 'Private record');
  assert.equal(projected.photoUrl, '');
  assert.equal(projected.personId, 'S', 'the id is kept so the tree stays structurally correct');
});

test('unverified submissions are not published to visitors', () => {
  const record = person({ visibility: 'public', status: 'pending', dateOfDeath: '1990', isDeceased: true });
  assert.equal(canView(record, 'public'), false);
  assert.equal(canView(record, 'family'), true);
  assert.equal(canView(record, 'admin'), true);
  assert.match(hiddenReason(record), /verification/i);
});

test('a free-text "Rejected (merged into X)" status still counts as rejected', async () => {
  const { parseStatus } = await import('../src/server/lib/flags.js');
  assert.equal(parseStatus('Rejected (merged into FAM-000001)'), 'rejected');
  assert.equal(parseStatus('Verified'), 'verified');
  assert.equal(parseStatus(''), 'pending');
});
