# Guest UI simplification plan

> **Status: implemented 2026-12-18.** Phase 1 `24e9276`, Phase 2 `c88d7f8`, Phase 3
> `d014e20` — tests 129 → 143 green. Phase 3 shipped the recommended
> direct-apply + undo variant (interrupt confirms deleted, undo re-queues the
> interrupted song via `/queue/next`); the shared-confirm merge was superseded
> by it. Clear-queue confirm retained as planned.

The phone guest page (`apps/control-plane/src/guest-ui.ts`, served at `GET /`) works but has
accumulated controls faster than layout discipline. This plan reduces visible controls per
surface without removing capability. No behavior/API changes; markup, CSS, and test
assertions only.

Design rules (from stated user UI philosophy, apply to every phase):

1. A click's consequence is visible before committing — but **direct-apply + undo beats
   review gates**; redundant confirms are noise.
2. Disabled controls must say why (existing aria-label pattern, keep it).
3. Big touch targets stay ≥44px; the user context is a dark party room, not a desk.
4. One status surface per panel. No explanatory paragraphs — labels and state text carry
   the meaning.

## Current clutter inventory (evidence)

- **Queue card** (`guest-ui.ts:252`, `queueCard()`): 7 interactive elements per card in
  two rows — `▶ ↑ ↓ ✕ ⋯` action grid (`queue-actions`) **plus** a per-card pitch stepper
  (`queue-pitch` −/＋/value). Two rows of chrome under every song title.
- **Controls panel** (`guest-ui.ts:149-171`): 5 transport buttons, then a 4-control pitch
  group (− / value / ＋ / Reset), then a `pitch-hint` line, a `control-status` line, a
  `control-labels` explanatory paragraph, then the auto-KJ host setting. Five stacked
  text/control bands for what is really "pause, skip, volume, key".
- **Three separate confirm dialogs** (`guest-ui.ts:183-191`): `play-now-confirm`,
  `queue-play-confirm`, `clear-queue-confirm` — the first two are the same "Interrupt?"
  sheet duplicated.
- **Song-actions sheet** (`guest-ui.ts:180-182`): already exists and already opens for
  queue items via `⋯` — it is the natural home for everything we are collapsing.

## Phase 1 — Queue cards: one row, one button (biggest win)

Card becomes: `position · title · requester · key chip · ⋯`

- Remove the always-visible `queue-actions` grid and `queue-pitch` row from `queueCard()`.
- Keep exactly one button per card: `⋯` (44px), same `queue-more` handler → song-actions
  sheet. Tapping the card body (title area) also opens it — the sheet is already wired
  for queue items (`action-add/next/now` hidden, preview shown).
- Extend the sheet for queued items with: **Play now**, **Move up**, **Move down**,
  **Remove**, and the **key stepper** (− / value / ＋, reusing the existing
  `pitchWrite` path with the item's `itemId`; value tappable to reset to 0). Disabled
  states say why (top/bottom of queue, ±6 limit), per existing patterns.
- Key chip on the card: small `Key −2` text, rendered only when `pitchSemitones ≠ 0` —
  zero-state shows nothing, so untouched cards stay clean.
- Result: 7 buttons/card → 1 button/card; queue scannability roughly doubles.

## Phase 2 — Controls panel: hero + two rows

- Replace the current stack with a **Now-playing hero**: artwork-free title/singer block
  (reuse `now-strip` content) with state text, then:
  - Primary row (large): **Pause/Resume**, **Skip**.
  - Secondary row: **Vol −**, **Vol ＋**, **Fullscreen**, **key stepper** (− / value / ＋,
    value tappable = reset). Volume on a phone is often hardware-controlled and fullscreen
    is a one-time fix, so these can be visually lighter — same 44px targets, smaller
    glyphs.
- Delete: standalone **Reset** button (value-tap replaces it), the `pitch-hint` line
  (fold its "lowest/highest key" text into the stepper's aria-labels + inline value text,
  already half-present), and the `control-labels` paragraph entirely.
- **Auto-KJ setting moves out of Controls** into the Profile flow (`change-token` sheet):
  it is a party-wide host setting, not a playback control. Keep the checkbox + hint, same
  `POST /control/auto-kj` call.

## Phase 3 — Confirmation consolidation + copy pruning

- Merge `play-now-confirm` and `queue-play-confirm` into one shared "Interrupt?" dialog
  parameterized by title (same copy, same confirm handler, one DOM node).
- Recommended (matches rule 1): replace the interrupt confirm with **direct-apply + undo
  toast** — "Now playing X · Undo" re-queues the interrupted song at the front
  (`POST /queue/next`), and the now-playing strip already shows the consequence
  instantly. Keep the confirm for **Clear queue** (bulk destruction, no single-step undo).
- Prune duplicate status surfaces: `pitch-hint`/`control-status` overlap disappears with
  Phase 2; keep `control-status` as the single line.

## Constraints

- Single static file, no framework/build step — keep everything inline in `guest-ui.ts`.
- Do not touch `guestWorker()` (connection/poll logic is correct and separate).
- No API changes: all actions already have endpoints (`/queue/move`, `/queue/remove`,
  `/queue/play`, `/control/pitch`, `/control/fullscreen`, `/control/auto-kj`).

## Tests (update in lockstep with each phase)

- `tests/guest-ui.test.ts` — static-HTML assertions reference removed markup
  (`queue-pitch-down/up` at lines ~130, `queue-actions`); rewrite to assert the new card
  shape, key chip zero/non-zero states, and sheet contents.
- `tests/guest-ui.behavior.test.ts` — DOM-driven tests for queue actions (move/remove/
  pitch, ~lines 534-553) must drive the sheet flow instead (open sheet → click action);
  add a key-chip visibility test and a card-tap opens-sheet test.
- New: undo-toast behavior test if Phase 3's direct-apply is adopted.
- Keep total guest-ui test count ≥ current 33+.

## Suggested order

Phase 1 alone removes ~70% of the visible clutter — do it first and dogfood at the next
party before deciding how aggressive Phases 2-3 should be. Each phase is a separate PR
with its tests green.