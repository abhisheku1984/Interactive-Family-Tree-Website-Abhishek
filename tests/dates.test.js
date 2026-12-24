import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSheetDate, formatDate, ageFrom, yearOf } from '../src/server/lib/dates.js';

test('parses ISO dates', () => {
  assert.deepEqual(parseSheetDate('1952-01-05'), { value: '1952-01-05', precision: 'day', circa: false });
});

test('parses textual dates in both orders', () => {
  assert.equal(parseSheetDate('5 Jan 1952').value, '1952-01-05');
  assert.equal(parseSheetDate('January 5, 1952').value, '1952-01-05');
  assert.equal(parseSheetDate('5-Jan-52').value, '1952-01-05');
});

test('prefers day/month for ambiguous numeric dates and says so', () => {
  const parsed = parseSheetDate('05/01/1952');
  assert.equal(parsed.value, '1952-01-05');
  assert.match(parsed.warning, /day\/month\/year/);
});

test('disambiguates when one part is over 12', () => {
  assert.equal(parseSheetDate('25/12/1948').value, '1948-12-25');
  assert.equal(parseSheetDate('12/25/1948').value, '1948-12-25');
});

test('keeps year-only precision instead of inventing a date', () => {
  assert.deepEqual(parseSheetDate('1948'), { value: '1948', precision: 'year', circa: false });
  assert.equal(parseSheetDate('circa 1940').circa, true);
  assert.equal(parseSheetDate('1948?').circa, true);
});

test('converts Google Sheets serial numbers', () => {
  assert.equal(parseSheetDate(45000).value, '2023-03-15');
  assert.equal(parseSheetDate('45000').value, '2023-03-15');
});

test('treats empty and unknown values as absent', () => {
  for (const value of ['', '  ', 'unknown', 'N/A', null, undefined, '-']) {
    assert.equal(parseSheetDate(value).value, null, `expected null for ${JSON.stringify(value)}`);
  }
});

test('rejects impossible dates rather than silently coercing', () => {
  assert.equal(parseSheetDate('1952-02-31').value, null);
  assert.equal(parseSheetDate('31/31/1952').value, null);
});

test('formats and ages dates', () => {
  assert.equal(formatDate('1952-01-05'), '5 January 1952');
  assert.equal(formatDate('1952'), '1952');
  assert.equal(yearOf('1952-01-05'), 1952);
  assert.equal(ageFrom('1952-01-05', '2020-03-01'), 68);
});
