# KC Studio design system

A calm, light, restrained tool for practice and choreography. The video and the dancers are the
colourful part of the screen; the chrome around them stays neutral and quiet.

## Principles

1. **Content first.** Video, silhouettes and scores carry colour. Chrome is greys, one accent, hairline borders.
2. **No decoration.** No glows, neon, decorative gradients, glassmorphism, blurred blobs or HUD styling.
   Depth comes from a 1px border and a surface step, not shadows. The only shadow is on floating layers
   (popovers, drawers, dialogs).
3. **One accent.** Cobalt is used for the primary action, selection and focus. Nothing else is blue
   except member colours on canvases.
4. **Readable numbers.** Scores and times use tabular figures and a fixed type scale. Grade colours are
   muted and always come with the grade word or a number, never colour alone.
5. **Flat hierarchy.** At most one level of card. Sections inside a card are separated by spacing or a
   hairline, not by another bordered box.

## Tokens (`src/app/globals.css`, Tailwind 4 `@theme`)

| Token | Value | Use |
| --- | --- | --- |
| `bg` | `#f7f7f8` | page background |
| `surface` | `#ffffff` | cards, panels, nav |
| `subtle` | `#f1f1f3` | insets, hover, segmented-control track |
| `hover` | `#ebebee` | hover on subtle |
| `line` | `#e5e5e9` | hairline borders, dividers |
| `line2` | `#d4d4da` | input borders, stronger dividers |
| `fg` | `#17171a` | primary text |
| `muted` | `#5b5b66` | secondary text |
| `faint` | `#8b8b96` | captions, placeholders |
| `accent` | `#3451d1` | primary button, selection, focus ring, links |
| `accent-soft` | `#eef1fc` | selected chip / row background |
| `accent-ink` | `#2a40a8` | text on `accent-soft` |
| `stage` | `#111113` | video and canvas backgrounds (stays dark) |
| `warn` / `warn-soft` | `#a8670a` / `#fdf4e3` | "needs a check" notices |

Grades have two shades: **ink** for text and UI marks on light surfaces, **paint** for strokes drawn on
the dark video / canvas.

| Grade | ink (UI) | paint (canvas) |
| --- | --- | --- |
| PERFECT | `#13795b` | `#34b38a` |
| GREAT | `#64780f` | `#b3c54a` |
| GOOD | `#b0640f` | `#e7a14b` |
| MISS | `#c23b3b` | `#ec6a6a` |

The four grades form one ordinal scale (green -> olive -> amber -> red) and stay clear of the accent
blue. The old bright yellow GREAT was unreadable on white.

Member colours (canvas and member dots, assigned by member order in the web app, 12 hues, mid
lightness so they read on both the dark stage and white UI):
`#4c7bd9 #e0645a #3aa57a #d99a2b #8a67d6 #2fa3b8 #d8679e #7d9b3c #c47a4a #5b8fbf #b05f8f #6f7fa0`.

Radius: `6px` (chips, inputs, small buttons), `10px` (buttons, list rows), `12px` (cards), `16px`
(stage, dialogs). Spacing uses the Tailwind 4px scale; card padding is 20px (16px on phones);
sections are 24-32px apart.

## Typography

Pretendard Variable, self-hosted from the `pretendard` npm package (no CDN). Tabular numbers everywhere.

| Role | Size / weight / tracking |
| --- | --- |
| Page title | 24px / 700 / -0.02em |
| Section title | 15px / 650 |
| Body | 14px / 450, line-height 1.55 |
| Small | 13px / 450 |
| Caption, label | 12px / 500, `faint` |
| Big metric | 48-64px / 700 / -0.03em, tabular |

No uppercase eyebrows with letter-spacing; labels are plain Korean in 12px `faint`.

## Components (`@layer components`)

- `.panel` white card, 1px `line`, radius 12px. `.panel-raised` same but for floating layers (+ shadow).
- `.btn` 36px, white, 1px `line2`; `.btn-primary` accent fill, white text; `.btn-ghost` no border.
- `.chip` 28px toggle, radius 6px; `data-on=true` -> `accent-soft` + `accent-ink`.
- `.seg` segmented control: `subtle` track, white selected segment with a 1px line.
- `.field` text input / select: 36px, white, 1px `line2`, accent focus ring.
- `.chip-dark` chip variant for controls on the dark stage (white when on).
- `.tag` 22px status label; an optional `<i>` child is a 6px colour dot.
- `.side-stack` / `.side-group` hairline-separated sections inside one panel; `.side-section` 16/18px
  padding, `.side-attn` adds a 3px warn edge, `.side-title` 13.5px semibold. `.row-btn` full-width list row.
- `.label` 12px `faint` caption. `.kbd` key hint.
- `.switch` on/off track inside a `role="switch"` row (follows the row's `aria-checked`).
- `.help-dot` 16px round `?` that explains a term in place (`title` + `aria-label`).
- Focus: 2px accent outline offset 2px on every interactive element.

## Canvas

- Skeletons: solid round strokes, no `shadowBlur`, no glow, 1px dark outline under light strokes on
  video so they read on bright frames.
- Stage / silhouette backgrounds: flat `stage` colour with a faint floor grid; no spotlight gradients.

## Plan (one stage at a time; each is screenshotted at 1440px and 390px, reviewed, then committed)

| # | Stage | Acceptance check |
| --- | --- | --- |
| 0 | This spec and plan | committed before any styling change |
| 1 | Tokens, type, base layout, nav; mechanical removal of dark-only class colours | every page renders on the light theme; nav is plain; no glow CSS left (canvas colours are fixed in their page stage) |
| 2 | Library (`/`, `/analyze` index): header, upload launcher, guide, cards | cards are one level, thumbnails flat, scores readable, phone grid is one column without overflow |
| 3 | Analyze player: header, stage overlays, transport, timeline, side panels, drawers, ID editor, floor calibration, reference compare, result dialog | no glow skeletons; side column reads as one list of sections; timeline legible on white |
| 4 | Practice card (`/analyze/<clip>/member/<id>`) | one card per issue, silhouettes on a flat stage, prints cleanly |
| 5 | Create (`/create`) | toolbar groups clear, stage/timeline/inspector aligned, phone view-only still works |
| 6 | Create library (`/create/library`) | review grid and filters consistent with the rest |
| 7 | Logo, favicon, nav mark | simple geometric mark + wordmark, single colour, works at 16px |
| 8 | README (`README.md`, `README.ko.md`) | rewritten, new screenshots from the redesigned UI, only verified claims |

## Round 2: first-time clarity

Goal: someone opening a page for the first time knows within five seconds what the page is and what
to do first, and the screen reads as a calm research prototype that can be shown anywhere.

### Rules

1. **One primary action per page, one default "simple" view.** Advanced controls move behind a single
   `도구` menu (player) or `고급 설정` disclosure (create). Nothing is removed; every control stays one
   click away, and a hidden setting that is switched on stays visible as a small removable status tag.
2. **Plain Korean.** Unavoidable terms (팀 싱크, 구간, 판정) get one line of helper text or a `?` tip
   in place. Empty states say what to do next. At most one guide/onboarding hint per page.
3. **Notices, not walls.** Long review lists (번호 확인 56곳, 역할 제외 제안) collapse into one short
   notice row that opens the full list in a side sheet.
4. **Simple timelines by default.** Show the score strip (player) or 8-count cards (create); detailed
   lanes sit behind a `자세히` toggle.
5. **Polish.** Same spacing steps (4/8/12/16/24), aligned column edges, neutral chrome, a single
   accent, real loading and empty states.

### Per-page acceptance check

Every stage commit records a first-time-user check in its body:
(a) **5-second test**: what is this page and what do I do first?
(b) **visible controls**: buttons, links and inputs inside `<main>` at 1440x900, above the fold and on
the whole page, before vs after (counted with a Playwright script).

Before counts (round 1 end, fold / page at 1440):
library 11 / 43, analyze index 13 / 40, player 25 / 64, practice card 3 / 4, create 118 / 407,
create library 36 / 353.

### Plan

| # | Stage | Acceptance check |
| --- | --- | --- |
| R2-0 | This plan | committed before any change |
| R2-1 | Player: header (title, `판정 기준`, `도구`), stage, play bar with status tags, simple score strip with numbered practice marks, right column = team score with helper text, "이번 영상에서 연습할 3가지", one ID/role notice row -> side sheet, member list; detail sections (지금 안무, 지표, 대형, 기준 비교) behind `도구 > 자세히 보기` | fold controls roughly halved; no unexplained term in the default view; the 56-row list is never on screen by default |
| R2-2 | Create: 3-step bar (1 노래 고르기 -> 2 인원·난이도 -> 3 만들기) with defaults, everything else under `고급 설정`; 8-count card strip by default, the multi-lane timeline behind `자세히` | fold controls under 40; step order is obvious without reading help |
| R2-3 | Library + analyze index: one primary action, clear empty state, thumbnail fallback (a missing or failed thumbnail shows a neutral placeholder, not a black box) | 5-second test passes on an empty and a full library |
| R2-4 | Practice card + create library: align with the same patterns (header, one primary action, helper text) | practice card stays as clear as before; review page has one obvious next step |
| R2-5 | README screenshots, if the UI changed visibly (UI-only, camera frames hidden) | no camera frames in committed images |

### Round 2 result

Visible controls in `<main>`, before -> after: fold (top inside the first screen) / seen (hit-tested visible) / page.

| Page | 1440 | 390 |
| --- | --- | --- |
| Player (`?t=63`) | fold 25 -> 15, seen 23 -> 15, page 64 -> 20 | fold 14 -> 5, seen 14 -> 5, page 64 -> 20 |
| Create | fold 118 -> 61, seen 64 -> 39, page 407 -> 61 | seen 12 -> 11, page 30 -> 27 |
| Library / analyze index | unchanged / +1 (new-analysis action) | unchanged / +1 |
| Motion review | fold 36 -> 35 (per-clip grid kept) | unchanged |

The "black thumbnails" were lazy images not yet loaded in a full-page capture (plus a stale dev server returning 500); unloaded and failed thumbnails now show a light placeholder. Not checked: the create layout between 1024 and 1279 px, and real source stills on the review page (the corpus videos are not on this machine, so the route answers 404).
