# Feedback design: what a squad should get back from one rehearsal video (2026-12-18)

Status: design (Claude), not implemented. Supersedes the layout parts of PLAN-ui-report.md.

## 1. What is wrong today (seen on /analyze, clip-54 bar 2)

- Seven things compete on one screen: member strip, video, bar strip, fix list, formation map, an 8 x N photo grid
  and a legend. A first-time user does not know where to look.
- Photos are 120 x 200 crops of one frame per count: blurry on stage footage, neighbours leak in, and most cells are
  mid-move ("움직이는 중") or empty. They show that the analysis exists, not what to fix.
- Words are system words: "앞 / -", "기준", "파트가 나뉨", near shown in red ("지금은 T (거의 같음)").
- Everything that differs is shown, including uncertain decodes, so it reads as "everyone is wrong".

## 2. Who asks what

| Person | Question | Wants back |
|---|---|---|
| Practice lead (선배, 안무 담당) | "우리 팀, 오늘 어디부터 다시 맞출까?" | 3 moments to re-drill, what the right move is, who to watch |
| Member (후배) | "나는 뭘 고치면 돼?" | my 3 habits, each shown next to a teammate doing it right, a loop to practise; what I did well |
| Both, later | "지난번보다 나아졌나?" | the same items compared across videos (needs a second video of the same routine) |

## 3. Principles

1. **Three, not thirty.** Team: at most 3 moments. Member: at most 3 habits. Everything else under "더 보기".
2. **Rank by what helps most**: recurring (2+ different 8-counts) before one-off, many members before one,
   clear before uncertain. Uncertain cells ("unsure") are never listed.
3. **Every item is one instruction + one clear picture + one loop.** Instruction in plain Korean, action first
   ("오른팔을 귀 옆까지 올리세요"). Picture: the member next to a teammate doing it right, at the same moment, large and
   sharp. Loop: the video at that moment, 0.5x, joint lines on that member only.
4. **Say what is right, not only what is wrong.** Each member card opens with one thing done well.
5. **Words a junior uses**: 팔 모양 / 박자 (빠름·늦음) / 자리 / 다리. No "파트", "기준", "near", "판정".
   "거의 같음" is yellow and never in red text.
6. **Honest about the machine**: a small "AI가 영상에서 읽은 결과예요 — 영상으로 꼭 확인하세요" once, not per item.

## 4. Feedback types (what can be computed now vs needs work)

| Level | Item | Source | Status |
|---|---|---|---|
| Team | Moments to re-drill: 8-counts with the most clear arm slips, weighted by members | sheet `relL/relR` | data exists |
| Team | Team habit: the same wrong shape for the same intended shape in 3+ members ("손허리로 돌아올 때 4명이 팔을 아래로") | sheet pairs | data exists |
| Team | Formation: pairs or positions off in 2+ 8-counts | sheet `formation` | data exists |
| Team | Timing: members consistently a count early/late | `canon_eval` timing per bar | not exported to sheet yet |
| Member | My habits: recurring (mine, part shape) pairs across 2+ 8-counts | sheet | data exists |
| Member | Timing / position / legs tendencies | as above | timing export needed |
| Member | Done well: best 8-count, steadiest shape | sheet | data exists |
| Member | "Arms a bit low / elbow bent" (degrees) | `form_checks.py` | needs export + relative-to-team baseline |

## 5. Screen (one stage at a time)

```
[영상 제목 · 7명 · 1분 31초]                         팀 | 1 2 3 4 5 6 7  (choose a person)

TEAM (default)                                    MEMBER (after choosing a number)
┌ 한 줄 요약: "대부분 잘 맞아요. 3곳만 다시 맞춰요" ┐   ┌ 잘한 점 한 줄                      ┐
│ ① 12번째 8카운트 5~6: 손허리로 돌아오기          │   │ ① 습관: 오른팔 위 대각 → 귀 옆까지   │
│    [바른 동작 큰 사진] [어긋난 3명 작은 사진]     │   │    [나] [잘한 팀원]  큰 사진 2장    │
│    ▶ 이 장면 0.5배로 보기                       │   │    ▶ 이 장면 연습하기 (3곳 연속 재생) │
│ ② …  ③ …                                       │   │ ② … ③ …                           │
│ 팀 습관 한 줄 · 대형 한 줄 · 박자 한 줄          │   │ 박자 · 자리 · 다리 한 줄씩          │
└──────────────────────────────────────────────┘   └──────────────────────────────────┘
[영상 + 8카운트 색 띠]  (always visible, clicking an item seeks here)
[자세히 보기 ▾]  the full count sheet, matched cells as dots, photos only where something is wrong
```

## 6. Pictures

- Server route extracts the frame from the source video at native resolution with ffmpeg, choosing the sharpest frame
  within ±2 frames of the count (lowest wrist speed from the stored keypoints), and crops around that member's
  keypoints (portrait, 25 % padding), 480 px tall, cached on disk in KC-local.
- Comparison pair: the member and the nearest teammate (on screen) who held the part's shape at that count.
- Joint lines drawn on the large photo for the arm in question only.
- No photo for mid-move or unsure counts.

## 7. Build order

1. Data: `lib/sheet/feedback.ts` (team moments, team habits, member habits, done-well; pure, tested), timing export
   from canon_eval into the sheet (optional field).
2. Frame route + cache.
3. Team view, member view, "자세히" sheet behind a disclosure; remove the always-on photo grid.
4. Check with Codex Astra 6.3 (AI) on screenshots: can a first-time viewer say what to fix in 10 s? Then club test.

## 8. Review (Codex Astra 6.3, AI, 2026-12-18) and what changed

Astra looked at the current page screenshot (it could not open this file) and named: members do not know their
number; "93 %" next to a wall of correction photos is contradictory; no song-wide "fix this first"; comparison
photos are small and the reference person changes; the sheet is too dense. Taken into the design:

- **Pick yourself by photo**, not by number: the member strip shows a sharp face-and-costume thumbnail per member.
- **Score words, not only a number**: "대부분 잘 맞아요 · 3곳만 다시" next to the percentage, and the photo grid is
  folded by default, so a high score is never shown next to a wall of red.
- **Practice lead mode**: the team moments in song order, each with "2카운트 전부터 반복" and big
  previous / repeat / next buttons (phone: video sticky on top, one card at a time).
- **Comparison**: two equal-size photos, "비교 기준 | 나", scaled to the same shoulder width, hands fully in frame,
  joint lines and an arrow only on the arm that differs; tapping plays one beat before and after, slowed, for both.
  "맞게 한 사람" is renamed "비교 기준".
- **Lead can correct the machine** per 8-count: 같은 동작 / 좌우 대칭 / 파트 나눔 / 판단 제외. Uncertain cells are
  out of the score and say "영상으로 확인해 주세요".
- Timing stays separate from shape. Count-level early/late is available now; sub-beat timing ("¼박 늦어요") needs
  arrival-time measurement (planned).
