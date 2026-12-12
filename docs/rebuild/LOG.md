# Rebuild log

Newest entry on top. Each entry: date · stage · who · what changed · how verified · next.

## 2026-12-13 · S4a · orchestrator — corpus downloaded, agents resumed
- Agents web-rebuild and analyzer hit their usage limit (S1 committed as 7131af7; S2/S3 partial, uncommitted) and were resumed with state notes.
- Downloaded 20 corpus clips (1080p, 1.5 GB) to `~/Desktop/KC-local/corpus/` + `manifest.json` (15 performances, 5 tutorials). 질풍가도 × 5 schools: 85lm83M1ydM (UNIST), C9er8zlV03g (충북), FscW1mPRiso (중앙), UJlXXOm4xeg (성균관), awuoiKzjS80 (이화). Caveat: id `-a1BDL2Jjsw` starts with a dash.
- Requested `kc-analyze batch <manifest>` from the analyzer agent.

## 2026-12-12 · S0c · orchestrator — pause (usage limit)
- Corpus list saved: `corpus.md`, `corpus-candidates.tsv` (68 candidates, top 15 + tutorials).
- Agents **web-rebuild** (S1+S3) and **analyzer** (S2) were still running when the orchestrator hit its usage limit; check `git log` and their own LOG entries for how far they got. Uncommitted work may exist in `apps/studio-web`, `packages/shared-domain`, `services/analyzer` — inspect with `git status` before continuing.
- Next after S1–S3: S4 download top corpus + batch `kc-analyze`, S5 generation v3 (beat-synced, realistic humanoid), S6 README with mermaid diagrams.

## 2026-12-12 · S0b · orchestrator — dispatch
- Research done → `stack-2026.md` (RTMO via rtmlib, trackers BoT-SORT + offline stitching + ids.json, Beat This!, homography; avoid AGPL YOLO/boxmot as defaults) and the full-length reference section in `reference-aidol.md`.
- Dispatched in parallel (Sonnet 5.5, high): **web-rebuild** (S1 contract types + S3 Next.js app in `apps/studio-web`, `packages/shared-domain/src/analysis-v3.ts`) and **analyzer** (S2 `services/analyzer`, CLI `kc-analyze`). Sample-list research pending → `/private/tmp/.../scratchpad/cheer-samples.tsv` (will be copied into `docs/rebuild/corpus.md`).
- If you resume after an interruption: check `git log`, each agent's LOG entry, then continue the S-stage table in `PLAN.md`.

## 2026-12-12 · S0 · orchestrator (Claude Opus 5.5)
- Reviewed v2; wrote `PLAN.md`, `CONTRACT.md`, `reference-aidol.md`.
- Probe: `Beat This!` (`final0`, MPS, no DBN) installs on Py3.12 arm64 (torch 2.15). On local excerpts: 질풍가도 135 beats, median IBI → 157.9 BPM, 4 beats/bar; Returns 157.9 BPM. v2 librosa said 152 BPM → v2 grid was off. Runtime ~90 s for both incl. model download.
- Research agents running: 2026 pose/track/beat stack survey; univ. 응원단 sample list (→ scratch TSV); reference video `Ow0nmT7SEHE`.
- Next: S1 contract types, S2 analyzer, S3 web rebuild (parallel).
