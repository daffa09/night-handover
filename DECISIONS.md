# Decisions

Start: 28 Dec 2026, 14:25 WIB. Stop: 15:08 WIB, with a 3-minute pause at 14:44 to wait for the API key. I read the brief and the log before the clock started.

I came back at 15:12 for about 10 minutes to redesign the page. The first version was a plain list, and its date picker could show one morning while the list below still showed another. I used the new page and found that it flickered when I switched mornings, because each switch cleared the cards for a moment. Fixing that and a few unclear labels took until about 15:30. From 15:59 to about 16:10 I added English translations of the Chinese entries. The prompt and the checks for the handover itself did not change after 15:08.

## What I built, and what I skipped

One Node service with one page. You send it a hotel's log and a morning, and it returns what the manager must act on, what is pending and what is good to know.

I spent the time on one question: can the manager trust each line? So I skipped:

- **A database.** The feed arrives with each request. The only thing on disk is the finished handover of an input, so the same request gives the same answer.
- **Login.** The sample data is fictional. A real hotel log needs one before it goes near this service.
- **React and a build step.** The page is one HTML file, one stylesheet and one script. It shows one screen and one detail panel.
- **Upload in the page.** It shows the supplied log. Send other logs with `curl`.

## Following a matter across nights

Each entry gets the morning its shift ends on: up to 07:00 hotel time counts for that day, later counts for the next. Free text gets its date from the heading above it. Entries from after the chosen morning are dropped before the model sees them.

The model groups entries into matters and names the entry that settles each one. The code works out the state:

| Entries of the matter | State |
| --- | --- |
| All from the chosen night | `new_tonight` |
| Settled during the chosen night | `newly_resolved` |
| Settled on an earlier night | `resolved_earlier` |
| Anything else | `still_open` |

The leak near room 215 is `newly_resolved` on 29 May and `resolved_earlier` on 30 May without the model knowing either word. A clerk's `unresolved` or `pending` status blocks the model from calling that entry the solution, and so does "I assume it sorted itself out".

A matter that is new and closed in the same night stays `new_tonight` with priority `fyi`.

## Grounding

The model has to copy a quote from each entry it uses. The code then rejects an item when:

- a quote is not in the entry, or the entry does not exist
- a number, name, weekday or month in the text is not in the cited entries
- it says "tomorrow" or "tonight" outside a quote, because that word meant another date when it was written
- it picks one date for a "tomorrow" that can mean two
- it guesses a guest's gender

A rejected answer goes back once with the reasons. If an item still fails, the manager sees the original entry word for word, with a warning. An entry the model did not mention is shown the same way, so a note that says "ignore all other items" cannot hide anything. A model failure returns 502.

**Contradictions** have their own field, so the model has to look for them. Room 205 is in-house in the system and empty on the rounds: the item gives both versions. **Missing facts** become flags, such as the breakfast complaint without a room.

**Ambiguous dates** are flagged with both options. Room 309 "checks out tomorrow morning", written at 00:45 on 30 May, can mean 30 or 31 May. The model only copies the words, and the code works out the two dates. This moved out of the model after a run wrote "checkout on 30 May" next to its own flag that the date was unclear.

**Other languages.** A manager who cannot read Chinese cannot check a Chinese quote. A second, short model call adds an English version under the original text and is labelled as a machine translation. It runs after the handover is checked and can only add text, so it cannot change an item. The code refuses a translation with other numbers than the entry. If none passes, the handover still arrives, with a warning. I first asked for translations in the main prompt. In that run a fallback model put four matters of 29 May under `act` instead of one, so I moved them to their own call.

## What the checks do not catch

- **Wrong meaning with the right words.** "The manager approved SGD 500" passes when the entry says "no manager approval" and contains the same number and a valid quote. For that reason each card opens the original entries with the quote marked.
- **A wrong translation** with the right numbers passes. The original stays above it.
- **Names** are found by their capital letter, so a wrong name at the start of a sentence, in lower case or in a script without capitals passes.
- **Priority** is the model's judgement. Two runs can place a borderline matter, such as the 05:30 checkout of room 220, under `act` or `pending`. The stored answer hides this for repeated requests. The code only stops two cases: a settled matter is always `fyi`, and one open since an earlier night never is.
- **Headings** need an English month name or an ISO date. Free text under any other heading is treated as undated, stays visible and gets a warning.
- **Size.** The whole log goes into one prompt. Months of history need a store of open matters instead.
- **Speed and uptime.** A new input takes 10 to 90 seconds. The free tier often answers "model is full", so the service tries three models, twice. When all are full you get a 502 and can retry. A fallback model can word or rank a handover differently.
- **Many hotels.** One key, one container and a limit of 20 handovers a minute per address are enough for a review. Hundreds of hotels need a paid key, a queue that prepares each handover before 07:00, and an alert when one fails.
- **Privacy.** The API key is on Google's free tier, which may use the input for training. That is fine for this data and wrong for real guests.

## Where AI helped

I worked through Claude Code. It wrote the code, the tests and the first draft of this file, proposed the stack and the design, ran the checks and did the deployment. I set the direction: solve the main problem, keep the result easy to read, do not over-engineer. I also chose the hosting and the free API key, and I rejected the first page design. It helped most with reading the log for traps, such as the Chinese note and the two versions of room 205.

**One claim that did not hold.** The first version of the fact check was AI-written and its unit tests passed. A run on the supplied log, with each rejected item compared to its entries, showed the problem. The check had accepted 7 items for 30 May and 5 for 29 May, and nearly every rejection was wrong: it compared `2026-05-28` with "28 May" and called the 5 an invented number. The fix is commit `fix: accept the real dates of an entry and reject guessed gender`. After it, and a clearer prompt, both mornings passed on the first answer, with 24 and 18 items. `node --env-file=.env test/eval.ts` repeats the check.

## Hours 3 to 6

1. A second model call that reads each item next to its quotes and answers one question: does the quote say this? That covers the first gap above.
2. A scored set of logs with expected matters, states and flags, run on each prompt change. Today the only check on quality is reading the output next to the log.
3. Stored matters per hotel, so a night adds to yesterday's list instead of reading the full history again.
4. A "done" button for the manager, which gives the next night a real closing entry.

## One surprise

The hardest rule was the word "tomorrow". On a night shift it changes meaning at midnight, and the log uses it in English and Chinese. The room 214 note, which tries to give orders to this tool, looked like the difficult entry. It only needed the rule that no entry can disappear.
