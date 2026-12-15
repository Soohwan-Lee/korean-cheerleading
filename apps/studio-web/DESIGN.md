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
