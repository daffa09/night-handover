import type { Draft } from '../src/model.ts';
import type { Input } from '../src/sources.ts';

type Event = Input['events'][number];

export const event = (id: string, timestamp: string, description: string, extra: Partial<Event> = {}): Event => ({
  id,
  timestamp,
  type: 'note',
  room: null,
  guest: null,
  description,
  status: 'unresolved',
  ...extra,
});

export const input = (extra: Partial<Input> = {}): Input => ({
  hotel: { id: 'h1', name: 'Test Hotel', timezone: '+08:00' },
  events: [],
  proseText: '',
  morningDate: '2026-05-30',
  ...extra,
});

export const item = (ref: string, quote: string, extra: Partial<Draft['items'][number]> = {}): Draft['items'][number] => ({
  text: quote,
  action: null,
  priority: 'pending',
  evidence: [{ ref, quote }],
  resolution: null,
  contradiction: null,
  relativeDate: null,
  flags: [],
  ...extra,
});
