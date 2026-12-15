# apps/studio-web

CheerSync studio (v3) — Next.js 16 (App Router) + Tailwind CSS 4 dashboard for viewing `kc-analysis-v3` results over the real video.

```bash
npm run dev        # http://127.0.0.1:4173
npm run build      # next build
npm run typecheck  # root tsc + next typegen && tsc
npm test           # node --experimental-strip-types --test (includes test/ here)
```

## Media access

Route handlers read from `KC_MEDIA_ROOT` (default `~/Desktop/KC-local`); nothing under it is ever committed.

| Route | Purpose |
|---|---|
| `GET /api/library` | `library/index.json`, else a scan of `library/*/analysis.json`, else the built-in synthetic `demo` clip |
| `GET /api/library/[clipId]/analysis` | `analysis.json` (header `X-KC-Has-Video: 1\|0`) |
| `GET /api/library/[clipId]/video` | video with HTTP `Range` (206) for seeking; symlinks allowed |
| `GET /api/library/[clipId]/thumb` | `thumb.jpg` |
| `GET/PUT /api/library/[clipId]/ids` | `ids.json` (`kc-ids-v1`) |

`clipId` must match `[A-Za-z0-9][A-Za-z0-9._-]*` and must resolve to a direct child of `library/`.

## Layout

- `src/app` — pages (`/` library, `/analyze/[clipId]`, `/create`) and API routes (`/api/library/*`, `/api/songs/*`).
- `src/components/player` — player UI (stage, timeline, HUD cards, drawer, ID editor).
- `src/lib/overlay` — pure drawing/geometry/interpolation (`draw.ts`, `geometry.ts`, `interpolate.ts`, `grades.ts`).
- `src/lib/analysis` — pure selectors over an analysis (`model.ts`, `hud.ts`, `drill.ts`, `bars.ts`, `ids.ts`, `scene.ts`).
- `src/lib/server` — media root, path guards, Range parsing.

`/create` (step 1): songs come from `$KC_MEDIA_ROOT/audio/*` or uploads; the beat grid is `$KC_MEDIA_ROOT/songs/<id>/beats.json`. If it is missing the page starts `uv run --project services/analyzer kc-analyze audio` in the background (`KC_UV`, `KC_ANALYZER_DIR` override the `uv` binary / analyzer folder) and shows its progress. Deep link: `/create?song=<id>&t=<sec>`.

Deep links for QA: `/analyze/demo?t=11.3&mode=coach&open=m2&focus=m2&editor=1`.

The built-in `demo` clip is **synthetic** (`packages/shared-domain/src/demo-analysis.ts`); its scores are invented and carry no empirical meaning.
