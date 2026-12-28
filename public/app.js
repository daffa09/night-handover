const $ = (id) => document.getElementById(id);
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

const translated = ({ translation }) =>
  translation ? [el('p', 'translation', el('b', '', 'In English (machine translation)'), translation)] : [];

function origin(source) {
  const when = source.timestamp?.replace('T', ' ').slice(0, 16);
  const about = [source.room && `room ${source.room}`, source.guest, source.status && `status: ${source.status}`];
  return [source.kind === 'event' ? 'Event' : 'Written log', source.id, when, ...about].filter(Boolean).join(' · ');
}

function stateText(item, sources) {
  if (item.state === 'new_tonight') return 'New overnight';
  if (item.state === 'newly_resolved') return 'Resolved overnight';
  if (item.state === 'resolved_earlier') return 'Resolved earlier';
  const since = item.refs.map((ref) => sources[ref].shift).filter(Boolean).sort()[0];
  return since ? `Open since ${day(since)}` : 'Still open';
}

/** "Room 208: the safe is locked" becomes a tag with 208 and the rest of the sentence. */
function split(item, sources) {
  const [, label, text] = item.text.match(/^([^:.]{2,40}):\s+(.+)$/s) ?? [];
  if (label) return { label, text: text[0].toUpperCase() + text.slice(1) };
  const room = item.refs.map((ref) => sources[ref].room).find(Boolean);
  return { label: room ? `Room ${room}` : 'Log entry', text: item.text };
}

function tag(label, item) {
  const room = label.match(/^Room (\d+)$/)?.[1];
  const node = el('span', `tag ${item.priority} ${item.state} ${room ? 'room' : ''}`, room ?? label);
  if (room) node.prepend(el('span', 'hidden', 'Room '));
  return node;
}

function next(item) {
  if (item.action) return [el('p', 'next', el('b', '', 'Next step'), item.action)];
  return item.priority === 'fyi' ? [] : [el('p', 'next none', el('b', '', 'Next step'), 'None suggested')];
}
const checks = (item) => item.flags.map((f) => el('p', 'check', f));

function openDetail(item, sources) {
  const { label, text } = split(item, sources);
  const quotes = (ref) => item.evidence.filter((e) => e.ref === ref).map((e) => e.quote);
  const entries = item.refs.map((ref) => sources[ref]).sort((a, b) => (a.shift ?? '').localeCompare(b.shift ?? ''));
  const close = el('button', 'button', 'Close');
  close.onclick = () => $('detail').close();
  const title = el('h2', 'text', text);
  title.id = 'detail-title';
  $('detail').replaceChildren(
    el('div', 'top', tag(label, item), close),
    el('p', `state ${item.state}`, stateText(item, sources)),
    title,
    ...next(item),
    ...(item.flags.length ? [el('h3', '', 'Check before you act'), ...checks(item)] : []),
    el('h3', '', 'What the log says'),
    el(
      'ol',
      'trail',
      ...entries.map((s) =>
        el(
          'li',
          '',
          el('b', '', s.shift ? `Night ending ${day(s.shift)}` : 'No date in the log'),
          el('span', 'meta', origin(s)),
          el('blockquote', '', ...marked(s.text, quotes(s.id))),
          ...translated(s),
        ),
      ),
    ),
  );
  $('detail').showModal();
  $('detail').scrollTop = 0;
}

function card(item, sources) {
  const { label, text } = split(item, sources);
  const urgent = item.priority === 'act' && item.state !== 'resolved_earlier';
  const entries = item.refs.length === 1 ? '1 log entry' : `${item.refs.length} log entries`;
  const more = el('button', 'more', el('span', '', `See ${entries}`));
  if (!urgent && item.flags.length) {
    more.append(' ', el('span', 'unclear', item.flags.length === 1 ? '1 thing unclear' : `${item.flags.length} things unclear`));
  }
  more.onclick = () => openDetail(item, sources);
  const node = el(
    'article',
    'card',
    el('div', 'top', tag(label, item), el('span', `state ${item.state}`, stateText(item, sources))),
    el('p', 'text', text),
    ...next(item),
    ...(urgent ? checks(item) : []),
    more,
  );
  return node;
}

function headline(title, summary) {
  $('headline').textContent = title;
  $('summary').textContent = summary;
}

function render({ items, sources, warnings, leftOut }) {
  const board = (list, className = '') => el('div', `board ${className}`, ...list.map((item) => card(item, sources)));
  const closed = items.filter((i) => i.state === 'resolved_earlier');
  const groups = Object.keys(GROUPS).map((key) => [
    key,
    items.filter((i) => i.priority === key && i.state !== 'resolved_earlier'),
  ]);
  const [act, pending, fyi] = groups.map(([, list]) => list.length);
  if (!items.length) headline('No handover for this morning', 'The log gave nothing to report.');
  else {
    headline(
      act === 0 ? 'Nothing to act on first' : act === 1 ? '1 thing needs you this morning' : `${act} things need you this morning`,
      `${pending} pending, ${fyi} good to know, ${closed.length} resolved on earlier nights`,
    );
  }

  const parts = [];
  if (warnings.length) parts.push(el('div', 'notice', ...warnings.map((w) => el('p', '', w))));
  for (const [key, list] of groups) {
    if (list.length) parts.push(el('section', '', el('h2', '', GROUPS[key], ' ', el('span', '', list.length)), board(list, key)));
  }
  if (closed.length) {
    parts.push(el('details', 'fold', el('summary', '', `Resolved on earlier nights (${closed.length})`), board(closed)));
  }
  if (leftOut.length) {
    const unused = leftOut.map((l) => el('div', '', el('blockquote', '', l.text), ...translated(l)));
    parts.push(el('details', 'fold', el('summary', '', `Not used: greetings and notes about the log (${unused.length})`), ...unused));
  }
  $('result').replaceChildren(...parts);
}

function fail(message, retry) {
  headline('The handover did not load', 'Nothing below is a result. Try again, or read the log itself.');
  const button = el('button', 'button', 'Try again');
  button.onclick = retry;
  const box = el('div', 'notice', el('p', '', message), button);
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
let latest;
const answers = new Map();

function load(morningDate) {
  if (!answers.has(morningDate)) {
    const answer = getJson('/handover', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...feed, morningDate }),
    });
    answers.set(morningDate, answer);
    answer.catch(() => answers.delete(morningDate));
  }
  return answers.get(morningDate);
}

function showLoading(morningDate) {
  headline(`Reading the log up to ${day(morningDate)}`, 'A morning that was not opened before can take a minute.');
  $('result').replaceChildren(el('div', 'board act', ...[0, 1, 2].map(() => el('div', 'ghost'))));
}

async function show(morningDate) {
  latest = morningDate;
  // A stored morning answers in well under 300 ms. Swapping to placeholders for that long reads as a flicker.
  const slow = setTimeout(() => latest === morningDate && showLoading(morningDate), 300);
  try {
    const handover = await load(morningDate);
    // Another morning may have been picked while this one was loading.
    if (latest === morningDate) render(handover);
  } catch (e) {
    if (latest === morningDate) fail(e.message, () => show(morningDate));
  } finally {
    clearTimeout(slow);
  }
}

function morningChoice(iso, checked) {
  const input = el('input');
  Object.assign(input, { type: 'radio', name: 'morning', checked, onchange: () => show(iso) });
  const [weekday, date, month] = day(iso).replace(',', '').split(' ');
  return el('label', '', input, weekday, ' ', el('b', '', date), ' ', month);
}

async function start() {
  try {
    const { mornings, ...sample } = await getJson('/sample');
    feed = sample;
    $('hotel').textContent = feed.hotel.name;
    $('mornings').append(...mornings.map((m) => morningChoice(m, m === mornings.at(-1))));
    await show(mornings.at(-1));
  } catch (e) {
    fail(e.message, start);
  }
}

$('detail').addEventListener('click', (e) => {
  // A click on the padding also has the dialog as its target, so check the position.
  const box = $('detail').getBoundingClientRect();
  if (e.target === $('detail') && (e.clientX < box.left || e.clientY < box.top)) $('detail').close();
});
start();
