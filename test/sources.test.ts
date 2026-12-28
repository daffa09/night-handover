import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { collectSources, headingShift, shiftOf, splitProse } from '../src/sources.ts';
import { event, input } from './fixtures.ts';

test('a shift ends at 07:00 in the hotel timezone', () => {
  assert.equal(shiftOf('2026-05-29T23:40:00+08:00', '+08:00'), '2026-05-30');
  assert.equal(shiftOf('2026-05-30T00:25:00+08:00', '+08:00'), '2026-05-30');
  assert.equal(shiftOf('2026-05-30T07:00:00+08:00', '+08:00'), '2026-05-30');
  assert.equal(shiftOf('2026-05-30T07:00:01+08:00', '+08:00'), '2026-05-31');
  assert.equal(shiftOf('2026-05-29T16:25:00Z', '+08:00'), '2026-05-30');
  assert.equal(shiftOf('2026-05-30T03:00:00Z', '-05:00'), '2026-05-30');
});

test('headings in several forms give the morning date', () => {
  for (const heading of [
    '## Night of Wed 27 May → morning Thu 28 May (relief staff)',
    '## Night of 27 May',
    'Night of May 27th to May 28th',
    '# 2026-05-27 / 2026-05-28',
  ]) {
    assert.equal(headingShift(heading, '2026-05-30'), '2026-05-28', heading);
  }
  assert.equal(headingShift('## Night of 31 Dec → morning 1 Jan', '2027-01-02'), '2027-01-01');
  assert.equal(headingShift('## Notes', '2026-05-30'), null);
});

test('prose keeps the original words, line breaks and language', () => {
  const [a, b, c] = splitProse('## Night of 27 May\nFirst line\nsecond <b>line</b>\n\n- 208 房 保险箱\n- last', '2026-05-28');
  assert.equal(a!.text, 'First line\nsecond <b>line</b>');
  assert.equal(b!.text, '- 208 房 保险箱');
  assert.equal(c!.shift, '2026-05-28');
});

test('entries after the morning are excluded and earlier nights are kept', () => {
  const { sources, later } = collectSources(
    input({
      morningDate: '2026-05-29',
      events: [
        event('late', '2026-05-29T23:40:00+08:00', 'too late'),
        event('b', '2026-05-29T00:10:00+08:00', 'last night'),
        event('a', '2026-05-26T00:20:00+08:00', 'old'),
      ],
      proseText: '## Night of 29 May\nalso too late',
    }),
  );
  assert.deepEqual(sources.map((s) => s.id), ['a', 'b']);
  assert.equal(later, 2);
});

test('repeated event ids are kept apart', () => {
  const same = event('a', '2026-05-30T01:00:00+08:00', 'one');
  const { sources, warnings } = collectSources(input({ events: [same, { ...same, description: 'two' }] }));
  assert.deepEqual(sources.map((s) => s.text), ['one', 'two']);
  assert.equal(new Set(sources.map((s) => s.id)).size, 2);
  assert.equal(warnings.length, 1);
});

test('the supplied log is read completely', () => {
  const read = (f: string) => readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8');
  const { sources } = collectSources(input({ events: JSON.parse(read('events.json')).events, proseText: read('night-logs.md') }));
  assert.equal(sources.filter((s) => s.kind === 'event').length, 26);
  const safe = sources.find((s) => s.text.includes('保险箱'));
  assert.equal(safe?.shift, '2026-05-28');
});
