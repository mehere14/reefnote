# Reefnote: group inheritance and inline field suggestions — implementation plan

Status: proposal, not yet approved (2026-11-12).
Read `SPEC.md` §0 (principles), §2.3–2.6, §5.4, §7, §8.2, §8.5–8.7, §11 and §15 first. This plan builds on existing cards, links, suggestions and the style resolver pattern. Do not add a parallel data model.

## 0. Why (short version)

1. **Groups.** A character who belongs to a group (family, faction, religion, crew, species) should start out with that group's beliefs, customs, food, speech and attitudes without the writer retyping them. The interesting characters are the ones who break from their group somewhere. The tool should make that break visible and deliberate, and the co-writer should treat it as tension, not an error.
2. **Inline suggestions.** Writers want ideas for one specific part of a card (this character's fear, this group's food taboos) right where they are typing, not in a chat they have to read through and convert.

Vocabulary:
- **Facet**: a `## Heading` section inside a card body (e.g. `## Beliefs`, `## Food`). Plain text, optional, any heading the writer wants. Same idea as the existing `## Voice` section.
- **Membership**: a `member of` link, character → group or group → group.
- **Stance**: how a character relates to one group facet: **Follows**, **Adds to**, or **Breaks from**.
- **Effective profile**: the character's own facets plus what they inherit, resolved like `resolveStyle`.

Non-negotiables (existing Reefnote principles, unchanged):
- No required fields. Facets are headings in `body`, not form fields. The raw note stays editable as one Markdown text.
- Inheritance is live, not copied. Editing a group updates every member.
- Every AI change is a suggestion the writer approves, including inline ones.
- Everything is versioned and reversible.

## 1. Data model

### 1.1 Facets = headings in body (no schema change)

A facet is any `## ` section in a character or group body. Matching between a group and a member is by normalised heading text (case, punctuation and `&`/`and` ignored) plus the alias list in the registry below. Text before the first heading is the card's intro and never inherits.

**Facet registry** (`src/lib/facets.ts`): drives the "+ Add section" menu, inline-suggest guidance, and alias matching. It is a list of suggestions, not a constraint. Unknown headings work everywhere; they just have no guidance and match by exact heading only.

| Tier | Facet key | Heading | Aliases | Inherits from groups |
|---|---|---|---|---|
| Core drive | want | Want | Goal | no |
| | need | Need | | no |
| | wound | Wound | Backstory wound, Ghost | no |
| | lie | The lie they believe | Lie, False belief | no |
| | fear | Fear | Fears | no |
| | flaw | Flaw | Fatal flaw | no |
| | stakes | Stakes | | no |
| | arc | Arc | | no |
| Identity | identity | Identity | Basics | no |
| | appearance | Appearance | Physical, Looks | yes (species, dress code) |
| Psychology | personality | Personality | Temperament | no |
| | values | Values & code | Morals, Code | yes |
| | secrets | Secrets | | no |
| | contradictions | Contradictions | | no |
| Worldview | beliefs | Beliefs | Religion, Faith, Spirituality | yes |
| | politics | Politics | Political views | yes |
| | customs | Customs & rituals | Traditions, Rituals | yes |
| | taboos | Taboos | Forbidden | yes |
| People | attitudes | Attitudes to others | Who they like, Who they distrust, Outsiders | yes |
| | relationships | Relationships | | no |
| | role | Role in the group | Rank, Position | no (group-only facet: `Roles`) |
| Texture | food | Food & drink | Diet, Food | yes |
| | likes | Likes | Loves | yes |
| | dislikes | Dislikes | Pet peeves, Hates | yes |
| | habits | Habits & routine | Routine | yes |
| | skills | Skills | Training, Abilities | yes |
| | dress | Dress | Clothing, Style | yes |
| Voice | voice | Voice | (existing §15 section) | yes, see §1.5 |

"Inherits: no" means the facet is personal. A group card can still have it (e.g. a faction's `## Want`), but members do not inherit it; it is shown as group context only.

### 1.2 Membership

New app-meaningful link label `member of` (add `GROUP_LABELS = ['member of']` in `src/lib/groups.ts`, and add the label to SPEC §2.5):

| Label | From → To | Meaning |
|---|---|---|
| `member of` | character → group, or group → group | Inherits the target group's facets. Group → group gives nesting (family → clan → nation). |

Rules (DB trigger + `core.ts` link validation, same pattern as `POV`):
- `from` must be a character or group, `to` must be a group.
- No cycles through `member of` (recursive CTE check on insert). Error: "That would make the group a member of itself."

Per-membership metadata lives on the **member card's** `fields` (strings only, so versioning and restore already work):

| Key | Example | Meaning |
|---|---|---|
| `groupOrder` | `"01JA…,01JB…"` | Priority of the character's direct groups, first wins on conflicts. Missing ids are appended in link-creation order. |
| `membership.<groupId>` | `"lapsed; left at 19"` | Free-text note on how they belong: leader, convert, lapsed, exile, undercover. Sent to the AI. |

### 1.3 Stances

Stored on the member card's `fields`, keyed by facet and source group:

`stance.<facetKey>.<groupId>` = `follows | adds | breaks`
`stanceWhy.<facetKey>.<groupId>` = free text, only meaningful for `breaks` ("Lost her faith when the temple let her brother die.")

`facetKey` is the registry key, or the normalised heading for custom facets.

Defaults when no stance is stored (computed, not written):
- Character section for that facet is **empty** → `follows`.
- Character section has text → `adds`.
- `breaks` is never a default. Only the writer sets it, directly or by accepting a suggestion.

### 1.4 Resolution (`src/lib/server/groups/resolve.ts`, `resolveProfile(cardId)`)

Mirror `style/resolve.ts`:
1. Collect the card's direct groups in `groupOrder`. For each, walk its `member of` ancestors breadth-first (closest first). Dedupe; first occurrence wins. Cap depth at 6.
2. For every facet that appears in the character body or any collected group, build:
   ```ts
   type FacetLayer = { groupId: string; groupTitle: string; groupRev: number; via: string[]; text: string };
   type ResolvedFacet = {
     key: string; heading: string;
     own: string;                                   // character's text, '' if none
     inherited: FacetLayer[];                       // in priority order
     stances: Record<string, 'follows'|'adds'|'breaks'>;
     why: Record<string, string>;
     conflict: boolean;                             // ≥2 groups give text and the character has no stance on the lower ones
   };
   ```
3. `via` records the path for nested groups ("Kira → House Oduya → The Ninth Clan").

Pure function, no AI, no writes. Used by the UI, context assembly and checks.

### 1.5 Voice

`## Voice` follows the same rules. A group's `### Dialogue` (dialect, slang, forms of address) is inherited by members whose own `### Dialogue` is empty or set to `adds`. Add one optional layer to `resolveStyle` after `dialogue_voice`: `group_dialogue`, the inherited group dialogue for on-stage characters, used only for that character's dialogue. A `breaks` stance on voice drops the layer and adds a line: "<name> deliberately does not talk like <group>: <why>."

### 1.6 Group-linked rules (optional, phase 3)

A group may link existing `rule` cards (subtype social custom, law, magic) with a new label `binds`: group → rule. Bound rules are shown on members as a read-only facet "Rules they live under" and can take a stance like any facet (key `rule:<ruleId>`). This reuses world-building cards instead of duplicating them in the group body.

## 2. UI

### 2.1 Profile view for character and group cards (`src/lib/components/ProfileView.svelte`)

Replaces the single Notes textarea on character and group cards. It is a lens over `body`:
- **Intro** block (text before the first heading).
- One **block per `##` section**, in body order. Each block has a heading (editable), a `MarkdownField`, a ✨ **Suggest** button (§3) and an overflow menu (rename, move up/down, delete section).
- **+ Add section**: menu of registry facets grouped by tier, plus "Custom heading…". Inserts `## Heading` at the end (or at the tier's natural position). Facets the character already has are hidden.
- **Edit as one note** toggle switches back to the raw Markdown textarea. Both views edit the same `body`, save on blur, and create versions as today.

Character only:
- **Groups** strip under the title: one chip per direct group in priority order (drag to reorder → `groupOrder`), each with its membership note on hover/tap. "+ Group" picker: existing groups, or create a new group card. Nested groups show as a muted path under the chip ("in The Ninth Clan").
- Under each facet block, an **Inherited** row per source group, collapsed to one line by default:
  - `From House Oduya · Follows` with the group's text in muted serif.
  - Stance pill toggle: **Follows / Adds to / Breaks from**. Choosing Breaks from opens a one-line "Why?" field (optional, encouraged with placeholder "What made them break from this?").
  - **Copy into character**: copies the inherited text into the character's own section (then stance becomes `adds`). For writers who want to fork and edit.
  - **Open group** link.
- A facet the character does not have but a group does is shown as a **ghost block** ("Beliefs · from House Oduya"), so inherited material is visible without the writer adding the section. Typing into it creates the section.
- **Conflict marker** on a facet when two groups both supply text and no stance resolves it: "House Oduya and the Fleet disagree on Food & drink." Buttons: set stances, or reorder groups.
- **Breaks** summary at the top of the Groups strip: "Breaks from 2 group norms" → click scrolls to them. This is the "what makes them interesting" view.

Group only:
- **Members** block: incoming `member of` links (characters and subgroups), each showing how many facets they break. Click opens the member.
- Section blocks get a small "Members inherit this" label when the facet is inheritable.
- **Part of** strip: the group's own `member of` targets.

Section view (§5.3): character cards show their group chips; group cards show member count.

Mobile: same blocks stacked; inherited rows are tap-to-expand; Suggest panel is full-width under the field.

### 2.2 Copy

Follow §4.6. Stance labels: "Follows", "Adds to", "Breaks from". Avoid "override", "inherit" in UI copy; use "From <group>" and "Same as <group>".

## 3. Inline field suggestions ("✨ Suggest")

Available on every facet block of character and group cards, and on every existing named field: chapter Purpose / Opens on / Closes on, beat What happens and the three trap-and-escape fields, scene plan. Same component everywhere (`InlineSuggest.svelte`).

### 3.1 Interaction

1. Click ✨ **Suggest** (label is "Suggest" when the field is empty, "Alternatives" when it has text). Optional: a small steer input appears in the panel header ("darker", "make it about money"); pressing Enter re-runs.
2. A panel opens **directly below the field**, streaming. It shows **3 options** as compact cards. Each card:
   - The proposed text (serif, scrollable past ~8 lines).
   - A one-line **why**.
   - A tag: **Fits <group>**, **Breaks from <group>**, or **Fresh** (no group relation). Group tags only on characters with groups.
   - Buttons: **Use** (replace the field / section), **Add** (append), **Edit** (opens the text inline, then Use/Add), **Not this** (reject).
3. Accepting a **Breaks from** option also sets `stance.<facet>.<group> = breaks` and pre-fills `stanceWhy` from the option's why (editable). The writer sees both changes in one confirmation line: "Updated Beliefs · now breaks from House Oduya."
4. Footer: **More** (3 new options, excluding everything shown so far), **Close**. Closing keeps unused options pending; reopening the panel shows them again without a new request. A small "3 waiting" dot on the ✨ button signals this.
5. When one option is used, its siblings in the batch are marked `superseded` and disappear from the panel.

Keyboard: `Alt+/` on a focused field opens the panel; ↑/↓ moves between options; Enter = Use; Shift+Enter = Add; Esc closes.

### 3.2 Flow `field_suggest`

Add to SPEC §8.2:

| Flow | Trigger in UI | Scope | Pass 2 may emit |
|---|---|---|---|
| `field_suggest` | ✨ Suggest on a field | card + field target | none (server parses options; see below) |

**Single pass, deterministic parse.** Like `chapter_draft`, pass 2 is skipped. Pass 1 is instructed to return exactly:

```
## Option 1
Kind: fits House Oduya | breaks House Oduya | fresh
Why: <one line>
<option text>
```

The server splits by `## Option N`, reads `Kind:` and `Why:` lines (strips them), resolves the group name in `Kind:` against the character's resolved groups (unknown name → `fresh`), and copies the remaining text verbatim. This keeps principle 4 (text is never re-summarised) without paying for a second call.

**Field targets.** Extend `update_card.field`:
- `fields.<key>` (existing), `body` (existing), `prose` (existing).
- New: `section:<facetKey or normalised heading>` → read/replace/append only that `##` section of `body`. Implement `getSection(body, key)` / `setSection(body, key, text, mode)` in `src/lib/markdown.ts`, reused by the voice flow. If the section does not exist, `setSection` creates it at the registry tier position.

**Suggestion rows.** Reuse `suggestions`:
- `origin = 'inline'` (new value), `action = 'update_card'`, payload `{card_id, field, text, kind, group_id?, batch_id, mode_hint}`.
- New status `superseded` (not fingerprinted, so ideas can come back in a later batch).
- Details drawer lists inline suggestions under the card in a collapsed "Inline ideas (N)" group, so they are reachable but do not crowd chat suggestions.

**Accept** (`POST /suggestions/:id/accept {mode: 'replace'|'append', edits?, stanceWhy?}`): same transaction as §8.6. Staleness for `section:` targets compares a hash of **that section** (stored as `payload.section_hash`) instead of the whole card `rev`, so editing another facet does not make the suggestion stale. If `kind = breaks`, the same transaction writes the stance keys on the card. One version is created for the combined change ("Used inline suggestion: Beliefs").

**Reject** (`Not this`): status `rejected`, fingerprint `update:{card_id}:{field}:{simhash(text)}` (existing rule). The last 20 rejected `what` lines for that card + field go into the next request's prompt.

### 3.3 Context recipe

Add to §7.3:

| Flow | P0 | P1 | P2 | P3 |
|---|---|---|---|---|
| `field_suggest` | self (full, with effective profile §4.1), field target text, facet guidance (registry), user steer | groups_of (full for the target facet, digest otherwise), linked (relationships, arc, `between`), premise | rules, other characters `ref` (to avoid duplicating someone), outline | rejections for this card + field |

For chapter/beat/scene fields, use that card type's existing `flesh` recipe plus the field target text and P3 rejections.

**Facet guidance** is a short per-facet hint stored in the registry, e.g. `lie`: "A false belief the wound taught them, phrased as something they'd say. It should be what the arc disproves." `food`: "Concrete dishes, rules and habits that reveal culture or personality, not a list of favourites."

### 3.4 Prompt (`ai/flows/index.ts`, `prompt-defaults.ts`)

```
Offer exactly 3 distinct options for the field "<heading>" on <card title>.
Each option must fit everything already written on this card unless you mark it as a break.
If the character belongs to groups: make at least one option follow a group, and one deliberately break from a named group in a way that creates story tension. Say which group in the Kind line.
If the field already has text, offer alternatives that are clearly different, not rewordings.
Be specific and concrete. No generic traits. Match the book's tone.
Return each option in this format: … (format block above)
```

Settings (§5.8): "Inline suggestions" → number of options (3 default, 2–5), "Always include one break from a group" (on by default), and model choice (main or structuring model; default main).

## 4. Co-writer awareness

### 4.1 Rendering an effective profile in context

Extend the `full` form of a character (§7.1) with a compact block after links:

```
Groups: House Oduya (lapsed; left at 19) ← The Ninth Clan; Free Fleet (pilot)
Follows: Food & drink, Customs & rituals (from House Oduya)
Adds to: Skills (Free Fleet)
Breaks from: Beliefs (House Oduya) — "Lost her faith when the temple let her brother die."
Unresolved: Food & drink — House Oduya and Free Fleet disagree
```

Inherited text itself is not repeated per character. It comes in once through the new `groups_of` item.

### 4.2 New context item `groups_of`

| Item | Content | Default form |
|---|---|---|
| `groups_of` | The resolved groups of every character in scope (self, cast_of_scene, linked characters), deduped, closest first. `full` for groups of the POV character and the scoped character, `digest` for the rest, `ref` beyond budget. | full / digest |

Add `groups_of` to recipes: `flesh`, `wantneed`, `voice_draft`, `field_suggest` (P1); `draft`, `dialogue`, `check` (P2); lane `scene_lanes` recipes (P2).

### 4.3 Prompt lines for drafting flows

Add to `draft`, `dialogue`, `chapter_draft`:
- "Characters behave according to their groups' beliefs, customs and attitudes unless the profile says they break from them."
- "Where a character breaks from a group norm and that norm comes up in the scene, show friction: a choice, a hesitation, someone noticing. Do not explain it."

### 4.4 Checks

**Deterministic** (§11, `origin='rule'`):

| Check | Rule | Flag text |
|---|---|---|
| Group conflict unresolved | `ResolvedFacet.conflict` is true | "<name>'s groups disagree on <facet>" |
| Break without a reason | stance `breaks` with empty `stanceWhy` | "Why does <name> break from <group> on <facet>?" (low priority, dismissible) |
| Empty group | group with members but no inheritable facets | "<group> has members but no shared traits yet" |

**AI** (`check` flow, character scope and scene scope):
- Character: compare own facet text against inherited text where the stance is `follows` or `adds`; flag contradictions with a fix offering **Mark as Breaks from** (sets the stance) or **Align with group** (update_card on the section).
- Scene: the existing continuity check receives `groups_of` and flags prose where a character contradicts a group norm they follow ("Kira eats meat; House Oduya is vegetarian and she follows it").

## 5. API

Add to `routes/api/[...path]/+server.ts` via `src/lib/server/groups/api.ts` (mirroring `handleLanes`):

```
GET    /api/cards/:id/profile                       → ResolvedFacet[] + groups (with via paths) + members (for groups)
PUT    /api/cards/:id/groups {order: string[], baseRev}            → sets groupOrder
PUT    /api/cards/:id/membership/:groupId {note, baseRev}
PUT    /api/cards/:id/stance {facet, groupId, stance, why?, baseRev}
POST   /api/cards/:id/sections/:facet/copy-from/:groupId {baseRev}  → copies inherited text into own section
POST   /api/cards/:id/suggest-field {field, steer?, exclude_batch_ids?}  → streams; returns {batch_id, suggestions[]}
```

Membership itself uses the existing links API with label `member of`. Accept/reject use the existing suggestions endpoints with the extensions in §3.2.

## 6. Build order and acceptance

**Phase 1: facets + groups (no AI)**
- Registry, section helpers, ProfileView with Add section and Edit as one note, `member of` validation and cycle check, resolver, Groups strip, inherited rows, stances, copy-into-character, ghost blocks, Members block, deterministic checks.
- Accept: on a sample novel, create group "House Oduya" with Beliefs, Food & drink, Customs; nest it under "The Ninth Clan" with Taboos; make Kira a member. Kira shows all four as ghost blocks with "From …" paths. Set Beliefs to Breaks from with a why. Add a second group with a different Food & drink → conflict marker and rule flag. Reorder groups → conflict resolves to the new first group. Edit House Oduya's Food & drink → Kira's view updates without a Kira version. History → Restore on Kira restores stances. Raw note toggle shows plain Markdown with no hidden markup.

**Phase 2: inline suggestions**
- `field_suggest` flow, `section:` targets, InlineSuggest component on facets and existing named fields, inline origin, superseded status, section-hash staleness, stance-on-accept, settings.
- Accept: ✨ on Kira's empty Fear → 3 options stream below the field, at least one tagged "Breaks from House Oduya". Use one → section filled, stance set, one version. "Not this" on another, press More → it does not come back. Close and reopen → remaining options still there. Edit Kira's Food section while a Fear suggestion is pending → it does not go stale. ✨ on a chapter's Closes on works the same way.

**Phase 3: co-writer awareness + extras**
- Effective profile rendering, `groups_of` item in recipes, drafting prompt lines, group dialogue style layer, AI checks, `binds` rules.
- Accept: draft a scene where Kira is POV and House Oduya customs come up → manifest lists `groups_of: House Oduya`; prose shows friction on her broken belief. Dialogue for a follower of the Free Fleet uses the fleet's slang. Character check flags a planted contradiction and "Mark as Breaks from" sets the stance.

## 7. Tests (vitest, `tests/groups.test.ts`, `tests/inline-suggest.test.ts`; never point smoke tests at the live DB)

- Section helpers: get/set/append/create section; headings with aliases; text outside the section untouched; round-trip with `## Voice` subsections.
- Membership: invalid endpoints rejected; cycle rejected; nesting depth cap; delete group → links cascade, stance keys for that group ignored (cleaned on next save).
- Resolver: priority by `groupOrder`; nearest ancestor wins; default stances; conflict detection; custom headings match exactly; non-inheritable facets never inherited.
- Versions: stance and order changes snapshot and restore.
- Inline flow: parser handles missing Kind/Why, extra options, unknown group names; exactly-N enforcement (fewer → shown, more → truncated); fingerprints exclude rejected; superseded siblings; section-hash staleness; breaks option sets stance in the same transaction.
- Context: effective profile block rendered; `groups_of` deduped and degraded by distance; style layer `group_dialogue` only for that character's dialogue; snapshot test that cards with no groups render exactly as today.
- Smoke: extend `scripts/smoke-unified.mjs` with group create → membership → stance → inline suggest against the isolated test server (port 4318).

## 8. Docs to update when done

`SPEC.md` (§2.4 facets, §2.5 `member of` and `binds`, §2.6 inline origin and superseded status, §5.4 Profile view, §6 API, §7.1 effective profile, §7.2 `groups_of`, §7.3 recipes, §8.2 `field_suggest`, §8.5 `section:` targets, §11 checks, §15.2 `group_dialogue` layer), `README.md` feature list, and a new `docs/characters-and-groups.md` user guide in the style of `docs/subplot-mode.md`.

## 9. Open questions for Mihir

1. Should group facets have a **strictness** (Strict / Typical / Loose) so the co-writer knows when breaking a norm has consequences in the world? Proposed as phase 3 via `fields.strictness.<facet>` on the group.
2. Should relationships (`relationship` cards) also be able to carry facets the two members share ("how they talk to each other")? Out of scope for now.
3. Default number of inline options: 3, or 2 to keep it fast?
