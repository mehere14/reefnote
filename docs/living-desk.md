# The living desk

`/n/<book>/desk` writes one scene on a page, with the cards it read on the left and the card changes it noticed on the right. Open it with **Write** in the book menu or **Open in Write** on a card.

## Names

The writer sees **Write** (`desk`), **Board** (`board`), **Brainstorm** (`night`), **Across the book** (`stack`) and **Story bible** (the cards). These names, and the text behind each tab's info icon, live in `src/lib/places.ts`. Addresses, stored data and the code keep the names in brackets, and so does the rest of this page.

The bar at the top is one shared part (`DeskNav.svelte`): tabs on the left, the novel on the right, in the same place on every tab. It is as wide as the window, so a page's own layout or scrollbar cannot move it. Anything only one tab has goes between the two, or on a line below when the window is narrow. `scripts/smoke-header.mjs` measures this at ten widths. The story bible has its own three-column layout and keeps its own list of tabs on the left.

The list in the top right corner changes the novel and loads a whole new page, so nothing carries over from one book to another. Work under way goes on in the server. Words typed but not sent stay on the device for that book and tab (`src/lib/unsent.ts`).

## What it promises

- A card appears on the left only if its words were in the stored request for that draft.
- A finished draft is pencil: an ordinary pending suggestion. The saved scene changes only on Keep. Undo restores the exact text from before.
- A draft is written on the server, beat by beat. Closing the page does not stop it. A blank or cut-off beat is tried once more, and after that the finished beats are kept and Try again continues from them.
- A card change needs a quote that is really in the scene. Handed-back changes are not suggested again.
- New chat puts the old chat away whole and starts from one page of notes.

## Steering

- Words sent while it writes are a note for the next beat, or the answer to an open question. It stops at two questions at most, and waits as long as it takes.
- Pause keeps every whole sentence, and Carry on continues from there.
- Once a scene is written there is one box and one Send button (`talk.ts`). The light model reads each message as talk, a change, an update or a fresh start. The plainest requests, such as "update the scene", are read by code (`asksFor`). When it is unsure, or the reading fails, the message is talk, because talk cannot change the scene.
- **The chat is a panel on the right**, as tall as the window. Scene, Both and Chat choose what shows, and the divider between them can be dragged, moved with the arrow keys, or double-clicked to reset. The width and the view are remembered in the browser (`src/lib/split.ts`), with a separate choice for phones, which show one side at a time. Asking something while only the scene shows opens the chat for the answer, and writing while only the chat shows opens the scene. Neither is remembered as a choice. As the scene gets narrower the two card columns share one, then sit above and below the page (container queries in the desk page), and the threads follow. `SplitViews.svelte` and `SplitDivider.svelte` know nothing about Write, so another place can use them.
- **Talk** is answered in words by the strong model, which gets the chat, the cards and the page as it stands. Drafts are left out of the chat it reads, since the page is given on its own. It is the same chat as Scene chat in the story bible. There, a scene opens on its own chat and a chapter opens on whichever of its chats was answered last, with a picker that names each one.
- **A change** touches only the lines it calls for. **Update scene** shows when there is talk newer than the last draft. The strong model reads the whole chat since New chat, works out what was decided, and returns one set of edits for each decision. A decision goes in whole or not at all (`applyChanges`), so the note under the chat lists what really changed, and says what did not fit.
- **Write it fresh** writes from the plan and the talk, and never sees the earlier drafts. Everything here stays in pencil until Keep.
- **Earlier versions** lists every finished version that reads differently from the page. Using one copies it back into pencil and leaves a line in the chat, so the next update knows.
- Below 1000 pixels wide, all four places share one phone layout (`.desk-page` in `styles.css`, `src/lib/desk-bars.ts`). The document itself scrolls, one Menu button holds the other places, and both bars slide away on the way down and return on the way up, at either end, on an error, or when focused. The message box is lifted above an iPhone's keyboard. The desk walkthrough checks this with real touch gestures, because a script can scroll a page that a finger cannot.
- A rule the writer states goes on the Book voice card at once, under "Rules from you", with an Undo. A rule guessed from edits or cuts waits in pencil.
- Each finished beat is checked against those rules. Words a rule bans in quotation marks are found by code, and a rewrite that repeats one is refused.

## Where things are

- `src/lib/desk.ts`: sentences, name threads and card lines. No model is involved.
- `src/lib/server/desk/draft.ts`: writing, retries, the stored card list, weather and noticing changes.
- `src/lib/server/desk/steer.ts`: questions, notes, rules and in-place changes.
- `src/lib/server/desk/api.ts`: `GET` and `POST /api/novels/:id/desk`.
- `src/routes/n/[novelId]/desk/+page.svelte`: the page.

`tool_uses` holds one row for each use of a tool: its name and the time, never the writer's words. An unfinished draft is a suggestion with the status `drafting`, which nothing can accept.

## Counting tools

`src/lib/server/usage.ts` counts a use and carries the tool's name to every AI call made inside it, so `llm_requests.tool` says who asked. Names and places are in `src/lib/tools.ts`. Settings shows both. Google Search is priced for its words, not for Google's own fee per search.

## Checking it

`npm test` covers the server. The browser walkthrough writes a made-up book with a local stand-in model, and fails on any unexpected browser or server error. Build to a separate folder so a running Reefnote keeps its own files:

```sh
REEFNOTE_BUILD_DIR=.svelte-kit/desk-build npx vite build
REEFNOTE_BUILD_DIR=.svelte-kit/desk-build node scripts/smoke-desk.mjs
```

## The night table

Ties between cards are links, shown as **Links/relationships**. Nothing offers a new relationship card any more. One made before still opens, and the Co-writer still reads it.

`/n/<novel>/night` is for thinking before there is a scene. It is in the book menu and Views, and on the desk's own bar.

- **Slips** (ideas, names, answers, checks) are `suggestions` rows with status `slip` and a fingerprint starting `slip:`. No review screen can accept that status, so what lies on the table never changes the book. Joined, set-aside and used slips keep their rows, so each step can be undone.
- **A card** made from an idea, or filed from the talk, is an ordinary pending suggestion. Keep, Hand back and Undo are the desk's.
- **A name** is checked against the names in the book in code (`clash` in `src/lib/desk.ts`). Using one renames the card, with Undo. Scenes already written keep the old name.
- **People**: “Create Oren, husband of Sabe and father of Tuck” lays one `people` slip with the cards, headings and links it would make (`src/lib/server/desk/people.ts`). Code decides who has a card already, keeps one link for each pair, and marks anything the writer did not say. Every line can be unticked. Keep saves the ticked lines in one transaction. Undo removes its links first, then its cards, and refuses if any of them has changed since.
- **Answers** list a source only when its exact words are in that card or its scene.
- **Facts** come from Google Search when the AI provider is Google (`src/lib/server/ai/google-search.ts`). The writer sees the question and presses Search before it is sent, and nothing else goes with it. Google's terms ask that the answer is shown unchanged beside its search suggestions and is not analysed, so it is one request, shown as given, and never put in the chat, a card or any later request. They also limit keeping results to two years. An answer with no source is not shown as a fact. A registered `ResearchTool` (`research-tool.ts`) is used first if there is one. Director's Theatre does not use Google Search, because it passes results to another model.
- The work runs in the server and carries on when the page closes. The page asks how it is going about once a second.
- **New chat** writes a page of notes and sets the slips aside.

Check it with `node scripts/smoke-night.mjs`. To test a build without touching the one the live app serves, set `REEFNOTE_BUILD_DIR=.svelte-kit/desk-build` for both `npx vite build` and the walkthrough. Do not run tests while a build is running.

## The board

`/n/<novel>/board` shows beats by chapter and lane. It reads and moves them through the lane services in `src/lib/server/lanes`, so the full lane view and the board always agree. The parts it shares with the night table are in `src/lib/server/desk/table.ts`.

- **A description the writer types** becomes the beat's text word for word. Their message goes to the model in numbered pieces, it answers with the first and last number, and code copies those pieces out of the message. The model still chooses the title (unless they gave one), lane, chapter and scene. One message can hold many beats, up to 20,000 characters. The limit of twelve is only for beats the model invents. Any run of eight or more typed words that no beat took is shown on the board as “Not put in any beat”.
- **Suggest beats** lays slips in pencil. A new chapter exists only as a title until a beat in it is kept.
- **Keep** makes the chapter, scene and lane a beat needs, then the beat. Beats with the same chapter and scene title share a scene. Undo takes back one press of Keep, and refuses when a kept beat was edited since. Anything else the writer has added to stays.
- **Moving** a beat that is alone in its scene moves the scene. A beat that leaves others behind gets a scene of its own.
- **Judge the structure** stores one review slip. It edits nothing, and a note disappears once its beat is rewritten.
- **Pull the plot** reads up to 20 pieces of old chat with the light model, keeps only points whose quote is really there, and asks the strong model for one plot. Unused points are always listed. Keep adds a new plot card and overwrites nothing.

Check it with `node scripts/smoke-board.mjs`.

The night table and the board are given what every card says, sharing 24,000 characters, because the usual context holds only the cards a message names. The board also gets the ideas still open on the night table, marked as undecided.

Move on a beat also chooses its scene: any scene in the book, or one of its own. The beat goes to the chapter that scene is in, and waits with it if it has none. Every scene picker lists scenes under their plots (`plots.ts`). A scene without a plot of its own takes the plot of its beats, one in several plots is listed once with the others named, and the rest come last under “Not in a plot yet”. An empty scene the board made is cleared away when its last beat leaves, unless the writer has done anything in it.

## The stack

`/n/<novel>/stack` works across the whole book. Everything it proposes is a set of `change` slips, each holding one scene's prose or one card's body before and after. Keep writes the whole set in one transaction and refuses if any text differs from its `before`. Undo does the same against `after`. So a set lands whole or not at all.

- **Check a fact** and **Carry a decision** share one pass. The light model reads every card and scene in pieces of about 60,000 characters and quotes the lines that matter. A quote that is not in the text is dropped. The strong model then sees only those lines, says which no longer fit, and rewrites them. The writer can leave any line out.
- **Rewrite many scenes** does one sample, then waits for a yes. A scene that comes back with less than 60% of its words is asked for once more, then refused, and the scenes already done stay ready.
- **Bring back lines** compares an earlier version with the scene in code. Chosen lines return beside their nearest surviving neighbour.

Check it with `node scripts/smoke-stack.mjs`.

## Details named in a rule

Rules are sent with every beat, so “show it in her hands” used to fill a scene with hands. `ruleDetails` in `src/lib/desk.ts` finds the things a rule names, leaving out craft words, whatever the rule forbids, and anything in the scene plan, the request or a card title. From the first beat, the writer is told that these are not things to mention each time. If a scene still goes past `detailLimit` sentences with one, the usual check against the rules rewrites the extra ones, in the same request. Code refuses a rewrite that keeps the detail. Nothing is shown as a warning or a broken rule.

## Overused gestures

Before each beat after the first, `overused` counts gestures such as hands, eyes and breath in the scene so far, and the writer is told to use the worn ones rarely. This came from two scenes written by a real model, where “show it in her hands” turned up in nearly every paragraph.

## The planner

Every message typed in a tab goes first to `POST /novels/<id>/plan` (`src/lib/server/desk/planner.ts`). The light model gets the tools of all four tabs, the last ten messages, what is on screen, and the titles of scenes and cards. It answers with steps, never with content. The strip above the message box is `Planner.svelte`.

- **Stays** when the tool belongs to this tab. The choice is handed to the tab, so the tab does not ask the model again. A message about one chosen idea, a job picked by hand in Across the book, a chosen paragraph and Update scene skip the planner. If it fails or answers badly, the message goes to the tab it was typed in, as before.
- **Moves** when it is sure the work belongs elsewhere. The other tab's own action is started on the server first, and if that is refused nothing moves. When it is not sure, it offers the move.
- **What it carries** is a brief: topic, decided, still open, cards, scenes. It is written into the other tab's chat, so every tool there reads it, and the writer can correct it and ask again. Each move is a row in `trips`. One is open for each tab, and for each scene in Write.
- **Go back** hands the words back only if the work had not finished, since that means it was the wrong place.
- **Several requests** in one message are done one at a time, each after a press on Next.
- **Finding** (`find.ts`) works in any tab. Code searches every card and saved scene for the words, so “it is not there” can be trusted. Every quote is checked by code. Old chats are searched too.
- **Changing cards** (`changes.ts`) works in any tab: add, reword, rename, other name, link, unlink, merge, delete, new. They are `edits` slips, so nothing is saved before Keep. Delete and merge ask once more. `remove.ts` stores every row that goes with a card by following the database's own foreign keys, so Undo restores links, history and chats. Scenes, chapters, beats and cards with others inside them are only deleted in the story bible.

## Edits that wait for a yes

Building up a card, setting up a scene, and voice and style all lay down the same thing: a slip of kind `edits` (`src/lib/server/desk/edits.ts`, shown by `EditSet.svelte`). Each line changes one heading, opening text, scene plan, chapter hook, link or new style card. Lines can be ticked, reworded, or, when they are options for one thing, chosen like a radio button with none chosen at first.

- Keep saves every ticked line in one transaction. A line that replaces text remembers what it replaces, and Keep refuses if that text has changed since.
- Undo first checks that nothing it would touch has been edited since, then restores text, chapter fields and links. A point of view or style that a Keep replaced comes back.
- The craft advice comes from the story bible's prompts (`getPrompt('flow.…')`), so changes made in Settings apply here too.

**Build up a card** (Brainstorm, `build.ts`): any card except chapters, scenes, beats and styles. One heading gives three options and leaves out ideas already shown. The whole card gives additions. It also works by asking in the chat.

**Voice and style** (Brainstorm, `build.ts`): for the book, one character, or a new scene style. A pasted passage becomes rules, and the passage itself is added word for word under Sample passages. Without one, it offers three choices. Text from the style library is used exactly.

**Set up a scene** (Write, `setup.ts`, place `setup`): plan, point of view, who is there, place, objects, chapter hooks and style. Names match existing cards only. A name with no card is reported, and nothing is made.

**Find contradictions** (Across the book): checks saved scenes one at a time. A clash is shown only when both quotes are really in the book. **Loose ends** lists setups, questions and escapes with quotes checked in the same way. An idea for a payoff can be pencilled on the Board with its beat type.

Two things are left out on purpose (2026-12-25): automatic warnings, which Mihir does not find useful, and drafting a whole chapter, because Mihir wants one scene at a time.

## Testing

Run builds and tests in a copy of the source outside this folder, with `NOVEL_STUDIO_DB=:memory:`. A build in this folder replaces what the live app serves, and a build opens the database it is pointed at. `scripts/smoke-build.mjs` covers the tools above `scripts/smoke-header.mjs` the top bar, and `scripts/smoke-planner.mjs` the planner.
