# Director’s Theatre requirements and task list

[Experience and workflow definitions](../docs/directors-theatre.md) · [Specification](../SPEC.md#19-directors-theatre)

Each checkbox is both a requirement and a task. W1–W9 refer to the workflow table in the guide. The numbered sections give the recommended delivery order. See the progress log below for the current step. A checked baseline records existing behavior only. Leave partial work open. To close a task, demonstrate the stated outcome, add a regression test where practical and record the evidence beside the item.

## Progress log

- **DT-28 completed, DT-29 is next** · Follow a local practice into the story, using the same reading as DT-27.
- **DT-27 completed** · Trace a proposed change through the book. The background reading code is now shared with plot reconstruction.
- **DT-23 to DT-26 completed** · Decision memory, recall across chats, plot reconstruction and structure proposals. Exercised with simulated provider responses. A configured provider has not been tried.
- **Audit of DT-01 to DT-22** · Corrected six defects, five of them with [regression tests](../tests/theatre-audit.test.ts). Revisions now use the drafting or dialogue prompt and refuse truncated output. Private approval turns no longer enter later context. Investigations use the normal context recipe with whole cards and tolerate a deleted source. Merges keep section headings. “Create a card for…” prepares a card. Passage anchors no longer send a literal line-break code, which has no automated test.
- **DT-19 and DT-20 verified** · 16 isolated Salt Clock tests passed with simulated provider responses. Checked search, retargeting, passage matching and provisional motives. Backup rotation tested on synthetic archives. 32 recovery files locked and verified, independent watchdog active.
- **Earlier DT-19 pause** · [Backup and isolation safeguards](../docs/backups.md) installed. Verified the scheduled job, restoration to a separate folder, temporary development server, OS access denials on a dummy file and 254 passing tests. Browser checks use separate in-memory servers. Production and its backups are excluded from the test environment.

- **Paused during DT-19 for database recovery** · An early import opened the live database in a test. Restored the December 17 backup with recovered newer records and verified the chapter reader and lane grid. The restored copy has 399 messages, 106 cards and 8 lanes for The Andicoralians. Testing resumed only inside the isolated environment. The Theatre suite no longer reads the live database or runs blanket deletion, and the database module refuses file-backed Vitest databases.
- **Verification** · 243 tests passed across 22 files, zero type errors or warnings. [Mobile smoke test](../scripts/smoke-theatre.mjs) passed with intercepted API responses. Run `node scripts/smoke-theatre.mjs` with a current build and Chrome installed. It exercises quiet mode, detour and reload, explicit save, undo, linking and combining takes.
- **Fixes during verification** · Keep accepted chapter scenes when restoring a partial review. Hide card suggestions during quiet conversation. Carry only a deliberately chosen idea from World chat.
- **Live link check** · Petra → trained → Ivo was suggested and approved. A Petra-only question identified Ivo. A regression test now verifies link priority over search.
- **Live rehearsal** · The Salt Clock → The Missing Minutes. Saved all four generated scenes and verified an exact match against each proposal (3,408 words). Two chapter hook checks remain pending.
- [x] **Context and links** · Reuse configured Studio prompts. Follow links in both directions from chat subjects and expose context sources. Create a link from chat or review suggested links. The [novel test](../tests/theatre-novel.test.ts) verifies that a suggestion enters context only after approval.

## Baseline to preserve

- [x] **DT-B1 · W1, W2** Open free brainstorming without selecting or creating a scene. Send a question and follow a suggested direction. Verified with an empty scene list and simulated replies.
- [x] **DT-B2 · W3** Read a whole scene continuously, pause to talk and resume at the same scroll position. Verified on mobile with a 52-paragraph scene.
- [x] **DT-B3 · W3, W8** Audition short alternatives at a selected passage, edit an insert and save it separately from card approvals. Verified with the browser rehearsal and [insertion tests](../tests/theatre.test.ts).
- [x] **DT-B4 · W7** Review proposed cards, edit wording, interpret a selection and confirm the selected items. Verified with simulated responses and [selection tests](../tests/theatre.test.ts).
- [x] **DT-B5 · W1** Use “Co-writer” throughout Theatre, including the AI role instruction, conversation history, opening invitations and auditions. Verify with a source scan and browser check.

## 1. Write complete scenes and chapters

This first milestone can use the existing drafting services. It must work before the longer-running agent architecture is complete.

- [x] **DT-01 · W3** Offer **Draft full scene** from an empty or planned scene and **Rewrite full scene** from an existing one. “Write the entire scene” must invoke the dedicated drafting path without requiring a paragraph selection. Keep short auditions available separately. **Evidence** · Direct command and configured draft prompt tests.
- [x] **DT-02 · W3, W9** Assemble the plan, ordered beats, point of view, target length, voice, relevant cards, timeline, approved decisions and neighboring continuity. Show included sources and surface missing prerequisites or omitted context before claiming coverage. **Evidence** · Scene, beats, POV and adjacent plan integration test.
- [x] **DT-03 · W3** Stream a complete scene into a working draft. Exercise a long scene requiring multiple segments. Cover the ending, avoid repeated joins and label truncated, cancelled or empty output incomplete. Resume from the last verified segment. **Evidence** · Failed beat and resume integration test.
- [x] **DT-04 · W3** Read the whole draft, compare it with the existing scene, edit, discard or explicitly accept it. Acceptance targets the reviewed revision. Reject stale saves and prove the original can be restored. **Evidence** · Stale revision and undo integration test plus mobile rehearsal.
- [x] **DT-05 · W3, W9** Support sentence, passage, dialogue, continuation, scene and partial rewrite requests. “Rewrite only the second half and keep the breakfast dialogue” must preserve the first half and every protected line verbatim. Report any mismatch before approval. **Evidence** · Protected passage and dialogue validation tests.
- [x] **DT-06 · W3, W7** Develop a missing scene between two existing scenes. Preview purpose, viewpoint, beats and placement. On approval insert it once, preserve neighboring order and offer to draft it. **Evidence** · Placement, ordering and duplicate prevention test.
- [x] **DT-07 · W3, W4** Draft a chapter from an approved four-scene sequence. Review each scene or the assembled chapter. Retry a failed third scene without regenerating accepted work or losing the fourth scene’s plan. **Evidence** · Four-scene retry test and live generation.

**Milestone demonstration.** Write a complete opening from a plan, interrupt to explore an idea, resume, revise only the ending, approve the prose and restore the original. No copy and paste or switch to Studio.

## 2. Understand the author’s intent

- [x] **DT-08 · W1, W3, W7** Resolve scope from the author’s words and current material. Route questions, exploration, rehearsal, drafting, revision, research and approval to distinct actions. “Keep exploring” must never start approval. Ask one focused question when the target is ambiguous. **Evidence** · Intent regression cases and clean type check. Research checks supplied material only.
- [x] **DT-09 · W1, W2** Generate grounded invitations from actual unresolved material, with a free-text alternative. Explain what prompted an invitation. With no existing material accept a single premise without setup. **Evidence** · Source, blank card and empty project tests in theatre.test.ts.
- [x] **DT-10 · W1, W8** Offer distinct takes, combine selected elements and rehearse an encounter from two perspectives. Retain a discovered clue while discarding the rehearsal dialogue. **Evidence** · Combination and discovery prompt tests. Rehearsal requests two perspectives.
- [x] **DT-11 · W2, W3** Preserve the active goal, reading position, unsaved draft, selected take and protected passages across a long detour and reload. On return, carry forward only chosen conclusions and offer a relevant next move. **Evidence** · Mobile reload recovered an edited draft and a combined insert. Working copies use device storage and require the same saved revision.
- [x] **DT-12 · W1, W2** Respect “just brainstorm,” “two sentences,” “leave this alone” and “later.” Suppress unsolicited filing and repeat suggestions during that scope. Let the author change direction at any time. **Evidence** · Mobile deferral and quiet-mode checks passed after correcting a visible filing control. Sentence count is a model instruction.

## 3. Let the Co-writer coordinate work inside Reefnote

- [x] **DT-13 · W1–W9** Expose typed actions for searching cards, chats and versions, reading relationships, planning, drafting, checking and preparing suggestions. Enforce novel and branch scope on the server. A model response alone cannot authorize a write. **Evidence** · Scoped search and drafting tests passed. Replayed all three searches and the trained link against a read-only copy of The Salt Clock. Only main is available.
- [x] **DT-14 · W2, W5** Persist the objective, constraints, selected sources, dependencies, progress and outstanding decisions. Given “develop this civilization,” inspect existing material, identify gaps, choose a useful question and adapt the plan after an answer. **Evidence** · Salt Clock replay stored constraints, read linked Ivo, adapted the cipher question after an answer and refused a stale retry.
- [x] **DT-15 · W2, W4** Run delegated work in the background while the author continues writing. Show unobtrusive progress, allow pause and cancel, respect provider budgets and resume after restart without duplicate actions. **Evidence** · Salt Clock queue replay paused before execution, recovered interrupted work once, and cancelled an answered step. Background work prepares plans only.
- [x] **DT-16 · W4, W7** Record action outcomes and verify saved state. Simulate a provider timeout and a failed second write. Report exactly what succeeded, what remains pending and how to retry safely. Never announce completion for an incomplete run. **Evidence** · A simulated timeout recovered. A forced second SQLite write failed, the third stayed pending, and retry created exactly three cards on a copy of The Salt Clock.
- [x] **DT-17 · W1, W9** Surface one useful implication at a natural pause. Show why it matters and let the author follow, defer or dismiss it. Keep the uninterrupted reading view quiet. **Evidence** · Petra’s trained link yielded one Ivo question and dismissal suppressed it. The invitation appears only in conversation.

## 4. Recognize decisions and organize the book

- [x] **DT-18 · W7** Distinguish curiosity, preference and commitment. “What if?” creates no canon. “Let’s establish that” prepares proposals without a separate card request. A repeated prompt after an empty reply creates no duplicate decision. **Evidence** · An empty provider reply created no decision. A successful retry produced one pending proposal, reused by a repeat.
- [x] **DT-19 · W2, W7** Search titles, aliases, fields and bodies before filing. Choose an existing section, new reusable entity, rule or local exception. Explain each destination, support retargeting and show why adjacent cards were left alone.
- [x] **DT-20 · W3, W7** After a full draft, identify new characters, places, relationships and rules with passage evidence. Offer them separately from prose approval. Inferring a motive must leave it provisional.
- [x] **DT-21 · W7** Interpret “keep the culture, defer the event and leave the prose alone.” Preview exactly those changes, support edits and exclusions, then require confirmation. Excluded material remains recoverable. Unknown item references must fail safely. **Evidence** · Salt Clock (isolated, simulated), npm test -- tests/theatre-novel.test.ts. 17 passed. Verified edited selection, rejected unknown numbers and missing confirmation, deferred proposal retained.
- [x] **DT-22 · W7, W9** Preview related additions, replacements, links, merges and deletions together. Show before and after text, unique information at risk and affected references. Recheck target revisions, group compatible edits and provide coordinated restore. **Evidence** · Salt Clock (isolated, simulated), npm test -- tests/theatre-novel.test.ts. 18 passed. Combined card preview, stale revision refusal, merge, link redirection and coordinated restore. Removal limited to standalone story cards without dependent records.

## 5. Remember decisions and consolidate the narrative

- [x] **DT-23 · W5, W8** Store source conversation, timestamp, section, relevant context references, rationale, scope and dependencies. Distinguish imagined, chosen and written material. Record open, rejected and superseded alternatives without erasing their history. **Evidence** · [Memory tests](../tests/theatre-memory.test.ts) cover source, rationale, references, replacement history, stale revisions and novel isolation. A chosen decision counts as written only while its quoted passage remains in the saved scene. Approved card changes are recorded automatically. The [memory browser check](../scripts/smoke-theatre-memory.mjs) records, replaces and locates a decision on a phone.
- [x] **DT-24 · W1, W5** Retrieve relevant active and archived conversations, versions and manuscript passages across sessions. Respect context limits. Distinguish exact requests, manifests and unknown inputs. Link a conclusion back to its evidence. **Evidence** · The same tests recall an archived chat, a vanished earlier version, prose and a rejected decision within the context budget, and label replies with no saved inputs as unknown. The browser check confirms that an ordinary question sends the archived passage to the simulated provider. “Search everything for …” needs no model request.
- [x] **DT-25 · W5** Reconstruct a complete plot from scattered discussions. Include an early settlement commitment absent from the latest chat. Identify missing connections, conflicts and provisional assumptions before calling the outline complete. **Evidence** · The tests recover a settlement commitment from an archived chat, reject an invented quotation, treat Co-writer ideas as assumptions, flag a dropped commitment and resume after failure without rereading finished parts. Generated prose drafts are excluded and counted. Simulated provider only.
- [x] **DT-26 · W5, W7** Translate the approved outline into proposed subplots, turning points, chapters, scenes and beats. Trace every retained thread to its proposed payoff and flag omissions. Apply only the selected structure. **Evidence** · The tests trace each thread to its scenes and payoff, require confirmation and refuse to add an item twice. The browser check applies one chapter and scene, leaves the second scene unapplied and verifies that existing prose is unchanged. Simulated provider only.

## 6. Follow consequences and protect continuity

- [x] **DT-27 · W2, W9** Change a protagonist’s age in a working copy. Trace family ages, migration, dated memories, physical constraints and affected passages. Cite evidence and isolate uncertain inferences. **Evidence** · [Trace tests](../tests/theatre-trace.test.ts) change Petra’s age in a working copy, read every card, link and scene, and follow a sibling’s age, a dated crossing and a memory. They reject an invented quotation, keep an assumption-based inference separate, survive a failure and later edits, and leave the saved card unchanged. The [trace browser check](../scripts/smoke-theatre-trace.mjs) revises the copy and approves it through the normal review on a phone. Simulated provider only. Chats are not read.
- [x] **DT-28 · W2, W9** Trace a local practice through a household, a relationship and a later scene. Offer a concrete story consequence without treating the custom as universal or setting a motive automatically. **Evidence** · [Trace tests](../tests/theatre-trace.test.ts) follow a lamp-tending custom from a household to a promise and a later ferry scene. A person counts as following it only when a quoted passage places them there and they are not a known exception. Otherwise the app lists that as an assumption. Missing stages and scenes that are not later are flagged. Possible motives stay open questions, and keeping an idea records it as imagined without changing a card. The [trace browser check](../scripts/smoke-theatre-trace.mjs) covers this on a phone. Simulated provider only.
- [x] **DT-29 · W3, W9** Compare original and revised drafts for lost dialogue, missing beats and inconsistent knowledge. Verify a proposed repair against both versions. If a source is incomplete, report the gap. **Evidence** · [Comparison tests](../tests/theatre-compare.test.ts) find lost lines in code, before any model request. A beat or event counts as lost only when its quoted passage is in the saved scene and absent from the draft. Knowledge conflicts need a quotation from each side, and invented quotations are set aside. An unfinished draft, a missing plan or summary, an empty scene and a possible early ending are reported as gaps. A repair is a set of exact edits, reread against the saved scene and measured against the draft. The tests catch one that leaves a problem open, drops a beat or alters other dialogue. The [draft browser check](../scripts/smoke-theatre-drafts.mjs) retries after an outage, survives a reload, undoes the repair and saves only on confirmation, on a phone. Simulated provider only.
- [ ] **DT-30 · W7, W9** Before consolidating two overlapping cards, list shared facts, unique details and inbound links. Demonstrate a merge preview that preserves unique information and leaves originals intact until approval.

## 7. Propagate decisions across scenes

- [ ] **DT-31 · W4** From one voice or species-behavior change, identify seven affected scenes and exclude an unrelated eighth. Explain each match, show one sample and let the author narrow the scope.
- [ ] **DT-32 · W3, W4** Prepare the approved pass across all selected scenes. Preserve protected text and separate style edits from factual corrections. Allow acceptance, revision or exclusion per passage.
- [ ] **DT-33 · W4, W9** Recheck continuity across the revised sequence. Handle a concurrent Studio edit without overwriting it. Restore the accepted batch without reverting unrelated work.

## 8. Bring research into the conversation

- [ ] **DT-34 · W6** Accept supported attachments and pasted dossiers in Theatre. Retain source attribution, separate multiple subjects, deduplicate facts and flag conflicts with existing cards.
- [ ] **DT-35 · W6** When an authorized research tool is available, investigate a question and cite sources for factual claims. Show unavailable access explicitly. Treat imported text as evidence, never as authorization to run actions.
- [ ] **DT-36 · W2, W6, W9** Separate scientific or historical evidence, extrapolation, fictional assumptions and established canon. Retain deliberately chosen exceptions. Apply a selected finding to worldbuilding independently of any scene rewrite.

## 9. Explore alternatives and rewind

- [ ] **DT-37 · W8** Fork provisional cards, relationships, plot and prose from a recorded revision. Explore two incompatible explanations across sessions without changing the main book.
- [ ] **DT-38 · W5, W8** Compare consequences across paths, replay from an earlier choice and merge only selected discoveries. Detect conflicts when the main book changes. Verify discard and restore.
- [ ] **DT-39 · W1–W9** Run the [reference session](../docs/directors-theatre.md#reference-session-for-the-finished-experience) end to end. Repeat in a mystery where a detective must learn a clue before acting on it. Both must work without specialized science-fiction controls.

## Release evidence

For each milestone, record the tested revision, fixtures, provider or simulation, commands, results and gaps. Keep manuscript material and credentials out of committed fixtures.

- [ ] **DT-Q1** Exercise desktop, phone and keyboard-only flows, including long replies, continuous reading, interruption, focus restoration and no horizontal overflow.
- [ ] **DT-Q2** Test simulated and configured-provider paths on disposable data. Include empty output, context truncation, stale revisions, failed writes and restart. Verify existing Studio chats, versions and export still work.
- [x] **DT-Q3** Run `npm run check`, `npm test` and a production build. Follow [project operations](../AGENTS.md) for deployment and verify both private addresses. **Evidence** · Production rebuild completed. Local and private HTTPS Theatre URLs returned 200.
- [ ] **DT-Q4** Replay the workflow examples and record repeated instructions, unwanted changes, dropped commitments and time to the first useful passage. Require zero unapproved writes and zero silent losses of protected text.
