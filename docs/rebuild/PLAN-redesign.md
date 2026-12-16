# Plan: redesign of the studio and a new figure renderer (proposal, 2026-12-17)

Why: the owner judged the current app "AI slop" (dark dashboard, purple accent, chips and pills everywhere, dense
panels, every page doing everything) and the skirted 2D mannequin unusable. Earlier feedback still holds: clean,
restrained, first-time-user obvious, one primary action per page, built in small stages with screenshots.

Nothing here is built yet. Each stage ends with a screenshot sent to the owner before the next one starts.

## 1. Direction

Subject: a university cheer squad checking a rehearsal video. Readers: juniors on a phone after practice, the
choreographer on a laptop. Primary job: "where was I off, and what do I drill?"

The look comes from the practice room, not from dashboards:

- **The count sheet is the hero.** Squads teach with 8-count sheets (bars of eight cells). The main view of every
  page is that grid: one row per member, one cell per count, a small pictogram per cell. Wrong cells are marked
  the way a coach marks a sheet (a red circle, a line under a late cell), not with badges.
- **Light, plain surfaces.** Off-white paper (cool, not cream), ink text, no gradients, no glow, no shadows under
  every box. Borders only where they separate real things (the grid, the video).
- **One accent, taken from floor marking tape** (yellow), used only for "now" (the playhead, the selected count).
  Right / wrong use a muted green and a clear red, and only inside the grid.
- **Numbers as jersey numbers.** Member numbers and count numbers set in a condensed sports numeral face; all other
  text in one Korean sans. No monospace labels, no all-caps eyebrows, no middle-dot meta strings.

Tokens (first draft, to be checked on screen):

| name | hex | use |
| --- | --- | --- |
| paper | #F6F7F9 | page |
| sheet | #FFFFFF | grid and video frames |
| ink | #1A2130 | text, pictograms |
| rule | #D9DDE4 | grid lines |
| tape | #F2C230 | playhead, selected count |
| right / off | #3E8E5E / #D2463A | cell marks only |

Type: Wanted Sans or SUIT (one Korean sans, OFL) for text; Barlow Condensed (OFL) for member and count numerals.
Layout: left-aligned, video and grid stacked on a phone, side by side on a laptop; settings behind one "more" menu.

## 2. Figure renderer

Options considered:

- 2D tapered polygons (current): looks like a paper doll, the skirt reads as a costume, depth is lost.
- Local pose-to-video generation (pose-guided diffusion): too heavy and slow for a practice tool, and it invents
  detail that the analysis did not measure. Not pursued.
- MHR / SMPL body mesh in the browser: realistic, but large per-frame data, model licences, and body shape draws
  attention away from the pose.
- **Chosen: a plain 3D mannequin built from the landmarks themselves** (three.js, MIT). Each limb is a capsule
  between two measured 3D joints, the torso a rounded block oriented by shoulders and hips, hands as flat
  mittens in line with the forearm (wrists straight, as in cheer). Matte clay material, one key light, a soft
  contact shadow, no clothes. No retargeting or IK is needed because the joints are already in 3D. The member's
  number sits on the floor disc. The same figure serves generation, the canonical "ghost" and the practice card.
- For real rehearsal video the figure is not drawn over people; the correct shape is a thin outline ghost over the
  member, and the offline MHR mesh video stays as an optional report clip.

## 3. Stages

- [ ] R1 mannequin prototype page (one figure, canonical poses + one real clip), screenshot, owner check.
- [ ] D0 tokens, fonts, base components (button, menu, grid cell); remove the old theme.
- [ ] D1 analysis result page: video + freeze line-up + count sheet (PLAN-ui-report 1.1, 1.2, 1.6a).
- [ ] D2 member card for phones (PLAN-ui-report 2.1).
- [ ] D3 library (home) and upload flow.
- [ ] D4 create page on the new renderer.
- [ ] D5 README and screenshots.
