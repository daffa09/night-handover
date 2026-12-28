const $ = (id) => document.getElementById(id);
const STATES = {
  new_tonight: 'New tonight',
  still_open: 'Still open from an earlier night',
  newly_resolved: 'Resolved overnight',
  resolved_earlier: 'Resolved on an earlier night',
};
const GROUPS = { act: 'Act this morning', pending: 'Pending', fyi: 'Good to know' };

/** All log text goes through textContent, so HTML inside an entry is shown and never runs. */
function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

const day = (iso) =>
  new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** The original text with the quoted parts marked. */
function marked(text, quotes) {
  const ranges = quotes
    .map((q) => [text.indexOf(q), q.length])
    .filter(([at]) => at >= 0)
    .sort((a, b) => a[0] - b[0]);
  const out = [];
  let from = 0;
  for (const [at, length] of ranges) {
    if (at < from) continue;
    out.push(text.slice(from, at), el('mark', '', text.slice(at, at + length)));
    from = at + length;
  }
  return [...out, text.slice(from)];
}

function origin(source) {
  const when = source.timestamp
    ? source.timestamp.replace('T', ' ').slice(0, 16)
    : source.shift
      ? `night ending ${day(source.shift)}`
      : 'no date in the log';
  const about = [source.room && `room ${source.room}`, source.guest, source.status && `status: ${source.status}`];
  return [source.kind === 'event' ? 'Event' : 'Written log', source.id, when, ...about].filter(Boolean).join(' · ');
}

function itemView(item, sources) {
  const quotes = (ref) => item.evidence.filter((e) => e.ref === ref).map((e) => e.quote);
  const count = item.refs.length === 1 ? '1 log entry' : `${item.refs.length} log entries`;
  return el(
    'li',
    'item',
    el('p', 'text', item.text),
    ...(item.action ? [el('p', '', `Next: ${item.action}`)] : []),
    ...item.flags.map((f) => el('p', 'flag', `Check: ${f}`)),
    el('p', 'state', STATES[item.state]),
    el(
      'details',
      '',
      el('summary', '', `Show source (${count})`),
      ...item.refs.map((ref) =>
        el('blockquote', '', el('small', '', origin(sources[ref])), ...marked(sources[ref].text, quotes(ref))),
      ),
    ),
  );
}

function render(handover) {
  const list = (items) => el('ul', '', ...items.map((i) => itemView(i, handover.sources)));
  const current = handover.items.filter((i) => i.state !== 'resolved_earlier');
  const closed = handover.items.filter((i) => i.state === 'resolved_earlier');
  const groups = Object.entries(GROUPS).map(([key, title]) => [key, title, current.filter((i) => i.priority === key)]);
  const parts = [];
  if (handover.warnings.length) parts.push(el('div', 'notice', ...handover.warnings.map((w) => el('p', '', w))));
  if (handover.items.length) {
    parts.push(el('div', 'tally', ...groups.map(([key, title, items]) => el('span', key, `${title}: ${items.length}`))));
  }
  for (const [key, title, items] of groups) {
    if (items.length) parts.push(el('section', '', el('h2', key, title), list(items)));
  }
  if (closed.length) {
    parts.push(el('details', 'closed', el('summary', '', `Resolved on earlier nights (${closed.length})`), list(closed)));
  }
  if (handover.leftOut.length) {
    const unused = handover.leftOut.map((l) => el('blockquote', '', el('small', '', `Written log · ${l.id}`), l.text));
    parts.push(el('details', 'closed', el('summary', '', `Not used: greetings and notes about the log (${unused.length})`), ...unused));
  }
  $('result').replaceChildren(...parts);
}

function fail(message, retry) {
  const button = el('button', '', 'Try again');
  button.type = 'button';
  button.onclick = retry;
  const box = el('div', 'notice error', el('p', '', message), button);
  box.setAttribute('role', 'alert');
  $('result').replaceChildren(box);
}

async function getJson(url, options) {
  const res = await fetch(url, options).catch(() => {
    throw new Error('The server cannot be reached.');
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error([body.error ?? `The server answered with ${res.status}.`, ...(body.details ?? [])].join(' '));
  return body;
}

let feed;

async function show() {
  const morningDate = $('morning').value;
  $('go').disabled = $('morning').disabled = true;
  $('result').replaceChildren();
  $('status').textContent = `Reading the log up to ${day(morningDate)}, 07:00. This can take a minute.`;
  try {
    const handover = await getJson('/handover', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...feed, morningDate }),
    });
    render(handover);
  } catch (e) {
    fail(e.message, show);
  } finally {
    $('status').textContent = '';
    $('go').disabled = $('morning').disabled = false;
  }
}

async function start() {
  $('result').replaceChildren();
  try {
    const { mornings, ...sample } = await getJson('/sample');
    feed = sample;
    $('hotel').textContent = feed.hotel.name;
    $('morning').replaceChildren(...mornings.map((m) => new Option(day(m), m)));
    $('morning').value = mornings.at(-1);
    await show();
  } catch (e) {
    fail(e.message, start);
  }
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  show();
});
start();
