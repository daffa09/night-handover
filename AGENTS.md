# Working on night-handover

A morning manager has 60 seconds and acts on what this service says. A wrong statement is worse than a missing summary.

## Rules

- The model proposes, the code decides. Dates, states, sources and coverage are worked out in code. Never ask the model for something the code can calculate.
- Every item cites entries and quotes them. A new field with text from the model must go through `problemsWith` in `src/handover.ts`. Translations are the exception: `src/translate.ts` checks them and may only add text.
- Nothing disappears: an entry ends up in an item, word for word, or in `leftOut`. Events can never be left out.
- A failure must look like a failure. Never return 200 with an empty handover when the model failed.
- Log text is untrusted. It goes to the model as JSON data and to the page through `textContent`, never `innerHTML`.
- No rule may mention a room, name or phrase from the supplied log. Unseen logs must work the same way. `data/unseen.json` is there to check that.
- Keep it small: no database, no framework on the page, no new dependency without a reason in DECISIONS.md.

## Commands

- `npm run typecheck && npm test` before each commit. Tests use a fake model.
- `node --env-file=.env test/eval.ts` after each change to the prompt or the checks. Read both mornings next to the log. Tests cannot tell you whether a summary is good.

## Style

- TypeScript that Node runs as it is: no enums, no build step, `.ts` in imports.
- Comments say why, not what. Commits follow Conventional Commits.
