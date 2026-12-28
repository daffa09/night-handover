/** Runs the supplied log through the real model: node --env-file=.env test/eval.ts [morning ...] */
import { readFileSync } from 'node:fs';
import { createHandover } from '../src/handover.ts';
import { gemini, type Log } from '../src/model.ts';
import { Input } from '../src/sources.ts';
import { addTranslations } from '../src/translate.ts';

const read = (f: string) => readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8');
const mornings = process.argv.length > 2 ? process.argv.slice(2) : ['2026-05-29', '2026-05-30'];

for (const morningDate of mornings) {
  const input = Input.parse({ ...JSON.parse(read('events.json')), proseText: read('night-logs.md'), morningDate });
  const log: Log = (m, d) => console.log(m, JSON.stringify(d));
  const { items, sources, leftOut, warnings } = await createHandover(input, gemini, log).then((h) => addTranslations(h, gemini, log));
  console.log(`\n=== ${morningDate}`, warnings, `left out: ${leftOut.map((l) => l.id)}`);
  for (const i of items) {
    console.log(`\n[${i.priority}] [${i.state}] ${i.text}\n   next: ${i.action}\n   refs: ${i.refs}`);
    for (const f of i.flags) console.log(`   flag: ${f}`);
  }
  for (const s of Object.values(sources)) if (s.translation) console.log(`\n${s.id}: ${s.text}\n   English: ${s.translation}`);
}
