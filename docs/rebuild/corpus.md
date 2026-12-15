# Corpus (S4, A9)

The research corpus is a set of public videos of Korean university cheer-club (응원단) action songs plus a few public teaching videos. This file describes the corpus only in general terms. Which clubs, schools and videos were used is deliberately **not** recorded in this public repository: the candidate list, the alias-to-video mapping and all media stay in the private local folder (`KC-local/corpus/private/`, outside git). Public docs refer to videos only by neutral aliases (`clip-01` … `clip-99`, `ref-01` … `ref-05`).

## Size (as of 2026-12-15)

- **Screened candidates:** 80 videos from about 24 clubs, metadata checked by hand (title, length, resolution, camera view, estimated members); a further ~46 were screened from 6-frame contact sheets during corpus v2 (A9).
- **Downloaded and analysed locally:** 38 videos, about 2.4 h in total — 33 performances and 5 tutorials, 1080p cap (34 at 1080p, 4 at 720p), audio kept. Library folders: 39 analyses (one extra is a 30 fps re-encode of the same file).
- **Dancers per video (as tracked by the analyzer):** 1 (solo tutorials) to 15; most performances have 7-13 members.
- **Tempo (beat tracker):** mostly 150-170 BPM, a few slow songs at 75-95 BPM.

## Camera and setting

- Fixed frontal camera is the target: front-wide (whole formation, full body), front-fixed (gym / studio / practice room) and frontal stage shots make up the analysed set.
- Kept as harder cases: dark stages with moving light beams and smoke, outdoor sports fields, a street show in everyday clothes, staircase stages with small far dancers, audience heads in the foreground.
- Excluded: close multicam edits, handheld fancams, follow-cams that zoom or reframe, vertical split edits, videos below 720p.

## Song types

- Action songs (액션곡) that many clubs perform to the same music (cross-club canon songs, e.g. a fast action song at ~157-165 BPM performed by 20 of the 80 candidates, and another by 13), plus club-specific action songs and pop-song covers.
- Tutorials: basic arm positions (incl. 45°/90° arm angles), step/jump vocabulary, slow mirrored teaching of one canon song.

## Selection criteria

1. Public video, whole formation visible, full body, fixed frontal camera, little editing.
2. 1080p preferred (720p accepted when the dancers are large).
3. Prefer performances of the same canon songs by different clubs (lets the same choreography be compared across clubs), then varied club-specific songs for vocabulary.
4. Tutorials only for move names and angle conventions, not for evaluation.
5. Download only into the local media root (`~/Desktop/KC-local/corpus/`, e.g. with `uvx yt-dlp --js-runtimes node`); never commit video, audio, frames or derived per-video data.
