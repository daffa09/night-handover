import { buildPrompt, Draft, type Generate, type Log, localTime, ModelError, shortDate } from './model.ts';
import { collectSources, type Input, type Source } from './sources.ts';

type State = 'still_open' | 'newly_resolved' | 'new_tonight' | 'resolved_earlier';
type DraftItem = Draft['items'][number];

export type Item = {
  text: string;
  action: string | null;
  priority: 'act' | 'pending' | 'fyi';
  state: State;
  refs: string[];
  evidence: { ref: string; quote: string }[];
  flags: string[];
};

export type Handover = {
  morningDate: string;
  items: Item[];
  sources: Record<string, Source>;
  /** Greetings and sign-offs, listed so that nothing disappears without a trace. */
  leftOut: { id: string; text: string; translation?: string }[];
  warnings: string[];
};

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const flagsOf = (i: DraftItem) => (i.contradiction ? [i.contradiction, ...i.flags] : i.flags);
/** "I assume it sorted itself out" settles nothing. */
const closingRef = ({ resolution }: DraftItem) => (resolution && !resolution.assumed ? resolution.ref : undefined);
const isOpen = (s: Source) => s.status !== 'resolved';

/** The dates decide the state, so the model cannot get it wrong. */
export function stateOf(refs: Source[], resolvedBy: Source | undefined, morningDate: string): State {
  if (refs.every((s) => s.shift === morningDate)) return 'new_tonight';
  if (!resolvedBy) return 'still_open';
  return resolvedBy.shift === morningDate ? 'newly_resolved' : 'resolved_earlier';
}

/** Every reason why this item cannot be traced to the entries it cites. Empty means it passed. */
export function problemsWith(item: DraftItem, byId: Map<string, Source>, timezone: string): string[] {
  const unknown = item.evidence.filter((e) => !byId.has(e.ref)).map((e) => `there is no entry ${e.ref}`);
  if (unknown.length) return unknown;

  const problems: string[] = [];
  for (const { ref, quote } of item.evidence) {
    const words = squash(quote);
    if (!words || !squash(byId.get(ref)!.text).includes(words)) {
      problems.push(`the quote "${quote}" is not in ${ref}`);
    }
  }

  const cited = [...new Set(item.evidence.map((e) => byId.get(e.ref)!))];
  const closedBy = closingRef(item);
  if (closedBy) {
    const closing = cited.find((s) => s.id === closedBy);
    if (!closing) problems.push(`the resolution ${closedBy} is not in evidence`);
    else if (closing.kind === 'event' && isOpen(closing)) {
      problems.push(`${closing.id} has status "${closing.status}", it cannot settle the matter`);
    }
  }

  // The day after an entry is allowed too: "tomorrow" written at 00:45 can mean either date.
  const unclear = item.relativeDate && byId.get(item.relativeDate.ref);
  if (item.relativeDate && !(unclear && cited.includes(unclear) && unclear.text.includes(item.relativeDate.quote))) {
    problems.push(`relativeDate "${item.relativeDate.quote}" is not in a cited entry`);
  } else if (unclear?.shift) {
    for (const line of [item.text, item.action ?? '']) {
      const chosen = possibleDates(unclear.shift).find((d) => line.replace(/night ending [\w, ]*?\d+ \w+/gi, '').includes(d));
      if (chosen) problems.push(`"${line}" names ${chosen}, but "${item.relativeDate!.quote}" can mean two dates; leave the date out`);
    }
  }

  const facts = cited
    .flatMap((s) => ['room', s.id, s.text, s.room, s.guest, localTime(s, timezone), ...(s.shift ? datesAround(s.shift) : [])])
    .join(' ')
    .toLowerCase();
  const numbers = new Set(numbersIn(facts));
  for (const line of [item.text, item.action ?? '', ...flagsOf(item)]) {
    for (const n of numbersIn(line)) {
      if (!numbers.has(n)) problems.push(`the number ${n} in "${line}" is not in the cited entries`);
    }
    // Capitalised words inside a sentence are names, days or brands. They must come from the log.
    // The label in front of the colon is a place in the model's own words, such as "Front Desk:".
    for (const [, name] of line.replace(/^[^:\d]{1,40}:/, '').matchAll(/[\p{Ll}\d,)]\s+(\p{Lu}\p{Ll}{2,})/gu)) {
      if (!facts.includes(name!.toLowerCase())) problems.push(`"${name}" in "${line}" is not in the cited entries`);
    }
    for (const gender of [/\b(he|his|him)\b/i, /\b(she|hers?)\b/i]) {
      const word = line.match(gender)?.[0];
      if (word && !gender.test(facts)) problems.push(`"${word}" in "${line}" assumes a gender; write "the guest"`);
    }
    const unquoted = line.replace(/["“][^"”]*["”]/g, '');
    const relative = unquoted.match(/\b(today|tonight|tomorrow|yesterday|last night)\b/i);
    if (relative) problems.push(`"${relative[0]}" in "${line}" has no fixed date; name the date or quote the entry`);
  }
  return problems;
}

/** "Tomorrow" in a night log is the morning that ends the shift, or the day after it. Gives "30 May" and "31 May". */
const possibleDates = (shift: string) =>
  [0, 1].map((offset) =>
    new Date(Date.parse(shift) + offset * 86_400_000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
  );

function dateFlag({ relativeDate }: DraftItem, byId: Map<string, Source>): string[] {
  const shift = relativeDate && byId.get(relativeDate.ref)?.shift;
  if (!shift) return [];
  const written = `"${relativeDate.quote}" was written during the night ending ${shortDate(shift)}`;
  return [`${written}. It can mean ${possibleDates(shift).join(' or ')}; confirm the date.`];
}

/** Every number in a text. "06:00" and "6am" count as the same time. */
export const numbersIn = (s: string) => (s.replace(/(\d):00\b/g, '$1').match(/\d+/g) ?? []).map((n) => n.replace(/^0+(?=\d)/, ''));

function datesAround(day: string): string[] {
  return [-1, 0, 1].map((offset) => {
    const date = new Date(Date.parse(day) + offset * 86_400_000);
    const long = date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
    return `${long} ${date.toISOString().slice(0, 10)}`;
  });
}

/** Checks the whole answer: which items pass, which fail and which entries nobody mentioned. */
function review(draft: Draft, sources: Source[], timezone: string) {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const checked = draft.items.map((item) => ({ item, problems: problemsWith(item, byId, timezone) }));
  const good = checked.filter((c) => c.problems.length === 0).map((c) => c.item);
  // Only free text can be small talk. An event the model wants to drop counts as missing.
  const smallTalk = new Set(draft.smallTalk.filter((t) => !t.mentionsProblem).map((t) => t.ref));
  const leftOut = sources.filter((s) => s.kind === 'prose' && smallTalk.has(s.id));
  const used = new Set([...good.flatMap((i) => i.evidence.map((e) => e.ref)), ...leftOut.map((s) => s.id)]);
  const missing = sources.filter((s) => !used.has(s.id));
  const mentioned = new Set(checked.flatMap((c) => c.item.evidence.map((e) => e.ref)));
  const problems = [
    ...checked.flatMap((c) => c.problems),
    ...missing.filter((s) => !mentioned.has(s.id)).map((s) => `entry ${s.id} is not used anywhere`),
  ];
  return { good, leftOut, missing, problems };
}

/** Shown when the model gave no provable summary: the entry itself, word for word. */
function rawItem(s: Source, morningDate: string): Item {
  const place = [s.room && `Room ${s.room}`, s.guest].filter(Boolean).join(', ');
  return {
    text: place ? `${place}: ${s.text}` : s.text,
    action: null,
    priority: isOpen(s) ? 'pending' : 'fyi',
    state: stateOf([s], isOpen(s) ? undefined : s, morningDate),
    refs: [s.id],
    evidence: [{ ref: s.id, quote: s.text }],
    flags: ['No verified summary for this entry. This is the original text; read it in full.'],
  };
}

export async function createHandover(input: Input, generate: Generate, log: Log): Promise<Handover> {
  const { hotel, morningDate } = input;
  const { sources, warnings, later } = collectSources(input);
  log('entries collected', {
    events: sources.filter((s) => s.kind === 'event').length,
    prose: sources.filter((s) => s.kind === 'prose').length,
    tonight: sources.filter((s) => s.shift === morningDate).length,
    afterThisMorning: later,
  });

  if (sources.length === 0) {
    warnings.push(
      later
        ? `No entries up to ${morningDate} 07:00; all ${later} entries are from later. Verify the feed.`
        : 'No input received; verify the feed.',
    );
    return { morningDate, items: [], sources: {}, leftOut: [], warnings };
  }
  if (!sources.some((s) => s.shift === morningDate)) {
    warnings.push(`Nothing was logged for the night ending ${morningDate}; verify the feed. Items below are from earlier nights.`);
  }

  let result: ReturnType<typeof review> | undefined;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const parsed = Draft.safeParse(await generate(buildPrompt(sources, morningDate, hotel.timezone, result?.problems), log));
    if (!parsed.success) {
      log('model answer has the wrong shape', { attempt, issues: parsed.error.issues.slice(0, 5) });
      continue;
    }
    const next = review(parsed.data, sources, hotel.timezone);
    log('model answer checked', { attempt, accepted: next.good.length, problems: next.problems });
    // An item that passed the first time is kept when the second answer spoiled it.
    const lost = new Set(next.missing.map((s) => s.id));
    const kept = result?.good.filter((i) => i.evidence.every((e) => lost.has(e.ref))) ?? [];
    const found = new Set(kept.flatMap((i) => i.evidence.map((e) => e.ref)));
    result = { ...next, good: [...next.good, ...kept], missing: next.missing.filter((s) => !found.has(s.id)) };
    if (next.problems.length === 0) break;
  }
  if (!result?.good.length) throw new ModelError('The language model gave no answer that could be verified');

  const { leftOut } = result;
  const undated = sources.filter((s) => s.shift === null && !leftOut.includes(s)).map((s) => s.id);
  if (undated.length) warnings.push(`No date found for ${undated.join(', ')}; check which night they belong to.`);

  const byId = new Map(sources.map((s) => [s.id, s]));
  const items = result.good.map((d): Item => {
    const refs = [...new Set(d.evidence.map((e) => e.ref))];
    const state = stateOf(refs.map((r) => byId.get(r)!), byId.get(closingRef(d) ?? ''), morningDate);
    // Settled matters need nothing. A matter that is open since an earlier night is never just "good to know".
    const priority = closingRef(d) ? 'fyi' : state === 'still_open' && d.priority === 'fyi' ? 'pending' : d.priority;
    return {
      text: d.text,
      action: d.action,
      priority,
      state,
      refs,
      evidence: d.evidence,
      flags: [...dateFlag(d, byId), ...flagsOf(d)],
    };
  });
  if (result.missing.length) {
    const ids = result.missing.map((s) => s.id);
    log('entries shown word for word', { ids });
    warnings.push(`Shown word for word, because no summary could be verified: ${ids.join(', ')}.`);
    items.push(...result.missing.map((s) => rawItem(s, morningDate)));
  }
  const rank = { act: 0, pending: 1, fyi: 2 };
  items.sort((a, b) => rank[a.priority] - rank[b.priority]);

  const referenced = new Set(items.flatMap((i) => i.refs));
  return {
    morningDate,
    items,
    sources: Object.fromEntries(sources.filter((s) => referenced.has(s.id)).map((s) => [s.id, s])),
    leftOut: leftOut.map(({ id, text }) => ({ id, text })),
    warnings,
  };
}
