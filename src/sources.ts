import { z } from 'zod';

const text = z.string().max(5000);

export const Input = z.object({
  hotel: z.object({
    id: z.string().min(1).max(100),
    name: z.string().max(200),
    timezone: z.string().regex(/^[+-]([01]\d|2[0-3]):[0-5]\d$/, 'use an offset such as +08:00'),
  }),
  events: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        timestamp: z.iso.datetime({ offset: true }),
        type: z.string().max(100),
        room: z.string().max(50).nullish(),
        guest: z.string().max(200).nullish(),
        description: text,
        status: z.string().max(50),
      }),
    )
    .max(2000),
  proseText: z.string().max(100_000),
  morningDate: z.iso.date(),
});
export type Input = z.infer<typeof Input>;

/** One entry of the log, structured or prose. `text` is always the untouched original. */
export type Source = {
  id: string;
  kind: 'event' | 'prose';
  text: string;
  /** English version of an entry in another language, made by the model. */
  translation?: string;
  /** Morning (YYYY-MM-DD) that ends the shift this entry belongs to. Null: the log gives no date. */
  shift: string | null;
  timestamp?: string;
  type?: string;
  room?: string | null;
  guest?: string | null;
  status?: string;
};

const DAY = 86_400_000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** A shift ends at 07:00 local time, so anything after 07:00 counts towards the next morning. */
export function shiftOf(timestamp: string, timezone: string): string {
  const [h, m] = timezone.slice(1).split(':').map(Number) as [number, number];
  const offset = (timezone[0] === '-' ? -1 : 1) * (h * 60 + m) * 60_000;
  const sevenOClock = 7 * 3_600_000;
  // -1 ms keeps an entry made at 07:00:00 exactly in the shift that ends then.
  return isoDay(Date.parse(timestamp) + offset - sevenOClock - 1 + DAY);
}

/** "Night of Wed 27 May → morning Thu 28 May" gives 2026-05-28. The year is the one nearest to the request. */
export function headingShift(heading: string, morningDate: string): string | null {
  const near = Date.parse(morningDate);
  const dates: number[] = [];
  const month = `(${MONTHS.join('|')})[a-z]*`;
  const pattern = new RegExp(`\\d{4}-\\d\\d-\\d\\d|(\\d{1,2})(?:st|nd|rd|th)?\\s+${month}|${month}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'gi');
  for (const m of heading.matchAll(pattern)) {
    const name = m[2] ?? m[3];
    if (!name) {
      dates.push(Date.parse(m[0]));
      continue;
    }
    const day = Number(m[1] ?? m[4]);
    const year = new Date(near).getUTCFullYear();
    const options = [year - 1, year, year + 1].map((y) => Date.UTC(y, MONTHS.indexOf(name.toLowerCase()), day));
    dates.push(options.reduce((a, b) => (Math.abs(b - near) < Math.abs(a - near) ? b : a)));
  }
  const last = dates.at(-1);
  if (last === undefined || Number.isNaN(last)) return null;
  return isoDay(dates.length > 1 ? last : last + DAY);
}

/** Cuts the free text into entries: one per bullet or paragraph, each under its dated heading. */
export function splitProse(prose: string, morningDate: string): Source[] {
  const entries: Source[] = [];
  let shift: string | null = null;
  let lines: string[] = [];
  const flush = () => {
    const entry = lines.join('\n').trim();
    lines = [];
    if (/[\p{L}\p{N}]/u.test(entry)) {
      entries.push({ id: `log_${entries.length + 1}`, kind: 'prose', text: entry, shift });
    }
  };
  for (const line of prose.split(/\r?\n/)) {
    if (/^\s*#|^\W*night of\b/i.test(line)) {
      flush();
      shift = headingShift(line, morningDate) ?? shift;
    } else if (/^\s*$/.test(line)) {
      flush();
    } else {
      if (/^\s*([-*•]|\d+[.)])\s/.test(line)) flush();
      lines.push(line);
    }
  }
  flush();
  return entries;
}

/** Both formats as one list, oldest first, without anything after the requested morning. */
export function collectSources(input: Input) {
  const warnings: string[] = [];
  const seen = new Map<string, number>();
  const events = input.events.map((e): Source => {
    const n = (seen.get(e.id) ?? 0) + 1;
    seen.set(e.id, n);
    if (n > 1) warnings.push(`Event id ${e.id} appears more than once; the copies are kept apart.`);
    const { description, ...rest } = e;
    return {
      ...rest,
      id: n > 1 ? `${e.id}#${n}` : e.id,
      kind: 'event',
      text: description,
      shift: shiftOf(e.timestamp, input.hotel.timezone),
    };
  });
  const all = [...events, ...splitProse(input.proseText, input.morningDate)];
  const sources = all
    .filter((s) => s.shift === null || s.shift <= input.morningDate)
    .sort(
      (a, b) =>
        (a.shift ?? '').localeCompare(b.shift ?? '') ||
        Date.parse(a.timestamp ?? '') - Date.parse(b.timestamp ?? '') ||
        0,
    );
  return { sources, warnings, later: all.length - sources.length };
}
