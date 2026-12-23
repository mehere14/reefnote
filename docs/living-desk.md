# The living desk

`/n/<book>/desk` writes one scene on a page, with the cards it read on the left and the card changes it noticed on the right. Open it with **Living desk** in the book menu or **Take to the desk** on a card.

## What it promises

- A card appears on the left only if its words were in the stored request for that draft.
- A finished draft is pencil: an ordinary pending suggestion. The saved scene changes only on Keep. Undo restores the exact text from before.
- A draft is written on the server, beat by beat. Closing the page does not stop it. A blank or cut-off beat is tried once more, and after that the finished beats are kept and Try again continues from them.
- A card change needs a quote that is really in the scene. Handed-back changes are not suggested again.
- New chat puts the old chat away whole and starts from one page of notes.

## Steering

- Words sent while it writes are a note for the next beat, or the answer to an open question. It stops at two questions at most, and waits as long as it takes.
- Pause keeps every whole sentence, and Carry on continues from there.
- Afterwards, words change only the lines they call for. **Write it fresh** starts over. Both leave the saved scene alone until Keep.
- A rule the writer states goes on the Book voice card at once, under "Rules from you", with an Undo. A rule guessed from edits or cuts waits in pencil.
- Each finished beat is checked against those rules. Words a rule bans in quotation marks are found by code, and a rewrite that repeats one is refused.

## Where things are

- `src/lib/desk.ts`: sentences, name threads and card lines. No model is involved.
- `src/lib/server/desk/draft.ts`: writing, retries, the stored card list, weather and noticing changes.
- `src/lib/server/desk/steer.ts`: questions, notes, rules and in-place changes.
- `src/lib/server/desk/api.ts`: `GET` and `POST /api/novels/:id/desk`.
- `src/routes/n/[novelId]/desk/+page.svelte`: the page.

There are no new tables. An unfinished draft is a suggestion with the status `drafting`, which nothing can accept.

## Checking it

`npm test` covers the server. The browser walkthrough writes a made-up book with a local stand-in model, and fails on any unexpected browser or server error. Build to a separate folder so a running Reefnote keeps its own files:

```sh
REEFNOTE_BUILD_DIR=.svelte-kit/desk-build npx vite build
REEFNOTE_BUILD_DIR=.svelte-kit/desk-build node scripts/smoke-desk.mjs
```
