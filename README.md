# Night handover

Turns a hotel's night log into the handover its morning manager reads at 07:00. It reads structured events and free text in any language, follows each matter across nights, and links every line to the entry it came from.

- Page: https://handover.daffathan-labs.my.id
- API: `POST https://handover.daffathan-labs.my.id/handover`

## Try it

```sh
# the supplied log, for the morning of 30 May
curl -s https://handover.daffathan-labs.my.id/sample \
  | jq '. + {morningDate: "2026-05-30"}' \
  | curl -s https://handover.daffathan-labs.my.id/handover -H 'content-type: application/json' -d @-
```

A new input takes 10 to 90 seconds. The same input again is answered at once. The service runs on Gemini's free tier: a 502 means every model was full, so try again after a minute.

## Run it

Needs Node 22.18 or newer and a Gemini API key.

```sh
npm ci
cp .env.example .env    # add GEMINI_API_KEY
npm run dev             # http://localhost:3000
npm test                # no key needed
node --env-file=.env test/eval.ts   # prints both handovers from the real model
```

## How it works

1. `src/sources.ts` checks the input, gives every entry an ID and the morning its shift ends on, and drops what was logged after 07:00 on the chosen morning.
2. `src/model.ts` asks the model to group the entries into matters. The model has to copy a quote for each entry it uses.
3. `src/handover.ts` checks every item against the log, works out the state from the dates, and shows an entry word for word when no item about it passes.
4. `src/translate.ts` adds an English version to entries in another language. The original text stays in `text`.
5. `src/server.ts` serves the API and the page in `public/`.

Response fields beyond the brief: `action`, `flags`, `evidence` (the quotes) on items, `translation` on sources in another language, and `leftOut` (greetings and sign-offs that no item uses).

The reasons and the known limits are in [DECISIONS.md](DECISIONS.md).
