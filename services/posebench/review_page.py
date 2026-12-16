"""Local review pages: an evaluated practice video and generated routines, viewable in a browser.

For each evaluated window, writes <work_root>/review/<alias>/index.html. The page shows:
- the source video with member numbers and the selected member's skeleton;
- a members x counts timeline coloured by the team-sync grade (click to jump to that landing);
- the reason for each flag, the standard-form note when present, timing, habits and arm circles.
<work_root>/review/index.html links every page and the generated routines (gen/<name>/preview.mp4).

The pages read the private local videos through relative paths and stay in KC-local; never commit them.

usage: python review_page.py [window id ...]   (default: every window with eval_<model>.json)
       python review_page.py --serve [port]      (open the pages at http://127.0.0.1:<port>/; the
                                                   built-in server answers video range requests, so seeking works)
"""

from __future__ import annotations

import html as html_mod
import json
import os
import sys
from pathlib import Path

import cv2
import numpy as np

from clips import media_root, work_root

MODEL = "sam3d-body-fast+stab"
PTS = [0, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]  # nose, shoulders, elbows, wrists, hips, knees, ankles


def aliases() -> dict[str, str]:
    p = media_root() / "corpus" / "private" / "aliases.tsv"
    out = {}
    if p.exists():
        for line in p.read_text(encoding="utf-8").splitlines()[1:]:
            c = line.split("\t")
            if len(c) > 1:
                out[c[1]] = c[0]
    return out


def clip_labels() -> dict[str, str]:
    """video id -> readable title for the local pages, e.g. "clip-37 · <club> · <song>". Club and song
    names come only from the private alias list (never from this code), so the pages stay private too."""
    p = media_root() / "corpus" / "private" / "aliases.tsv"
    out = {}
    if p.exists():
        rows = p.read_text(encoding="utf-8").splitlines()
        head = rows[0].split("\t") if rows else []
        for line in rows[1:]:
            c = dict(zip(head, line.split("\t")))
            if not c.get("video_id"):
                continue
            club = c.get("club", "").strip()
            parts = [c.get("alias", "").strip()]
            if club and not club.startswith("("):
                parts.append(club)
            parts.append(c.get("song", "").strip() or c.get("title", "").strip())
            out[c["video_id"].strip()] = " · ".join(x for x in parts if x)
    return out


def gen_label(name: str, r: dict, labels: dict[str, str]) -> tuple[str, str]:
    """A generated routine's readable title and a one-line explanation (which method, which try)."""
    mode = r.get("mode")
    if mode == "E":
        title, how = "E · 동작 사전 + 구절", "반복해서 나온 8카운트 동작을 통째로, 항상 이어 추는 묶음은 묶음째 이어 붙임"
    elif mode == "C":
        title, how = "C · 원본 8카운트 재조합", "원본의 8카운트를 그대로 골라 이어 붙임 (사전 없이)"
    elif name.startswith("agy"):
        title, how = "D · 4카운트 조각 (외부 검토 " + ("후" if "after" in name else "전") + ")", "외부 검토(agy) 전후 비교용"
    elif name.startswith("demo"):
        title, how = "초기 데모", "첫 생성 방식"
    else:
        title, how = "D · 4카운트 조각 연결", "4카운트 조각을 이어 붙인 이전 방식"
    tags = []
    if r.get("style") == "base":
        tags.append("기준 스타일 동작만")
        how += "; 기준 스타일(sources.tsv 5열 base)로 표시한 영상에서 나온 동작만 사용"
    if mode == "E" and ("-v3-" in name or r.get("style")):
        tags.append("3차: 바닥 접촉·포물선 점프·회전 이음")
    elif "-v2-" in name:
        tags.append("2차")
    elif mode in ("E", "C"):
        tags.append("1차")
    seed = next((x[1:] for x in name.split("-") if x[:1] == "s" and x[1:].isdigit()), None)
    if seed:
        tags.append(f"시드 {seed}")
    audio = str(r.get("audio") or "").rsplit(".", 1)[0]
    song = labels.get(audio, "")
    if song:
        tags.append("음악 " + song.split(" · ", 1)[0])
    return f"{title}" + (f" ({', '.join(tags)})" if tags else ""), how


def page_data(wid: str) -> dict:
    d = work_root() / wid
    ev = json.loads((d / f"eval_{MODEL}.json").read_text(encoding="utf-8"))
    tr = json.loads((d / "tracks.json").read_text())
    z = np.load(d / f"pose_{MODEL}.npz")
    kp = z["kp"]
    H, W = cv2.imread(str(d / "frames" / "000000.jpg")).shape[:2]
    cols = ev["member_track_cols"]
    T, M = kp.shape[0], len(cols)
    sk = np.full((T, M, len(PTS), 2), -1, np.int16)
    for m, cs in enumerate(cols):
        for fi in range(T):
            for c in cs:
                k = kp[fi, c]
                if not np.isnan(k[0, 0]):
                    xy = np.stack([k[PTS, 0] / W, k[PTS, 1] / H], -1)
                    sk[fi, m] = np.where(np.isnan(xy), -1, np.round(xy * 1000)).astype(np.int16)
                    break
    return {"wid": wid, "t0": float(tr["frames"][0]["t"]), "fps": float(tr["fps"]), "aspect": W / H,
            "eval": ev, "skel": sk.reshape(T, -1).tolist(),
            # reviewers' earlier decisions on separate parts (not the automatic lead exemption)
            "roles": (json.loads((d / "roles.json").read_text(encoding="utf-8")) if (d / "roles.json").exists()
                      else {"own_part": {}, "not_own_part": {}})}


HTML = r"""<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><title>__TITLE__</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root{--ink:#1d1f22;--mute:#6b7078;--line:#e4e6ea;--bg:#fafaf9;--ok:#8fbf9a;--slight:#e9b45a;--off:#d9574f;--none:#eceef0;--move:#fff}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 Pretendard,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;color:var(--ink);background:var(--bg)}
header{display:flex;align-items:baseline;gap:16px;padding:18px 28px;border-bottom:1px solid var(--line);background:#fff}
header h1{font-size:18px;margin:0;font-weight:650}header .meta{color:var(--mute)}header a{margin-left:auto;color:var(--mute);text-decoration:none}
main{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:20px;padding:20px 28px;max-width:1500px;margin:0 auto}
.card{background:#fff;border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.card h2{font-size:13px;font-weight:650;margin:0 0 10px;color:var(--mute);letter-spacing:.02em}
#stage{position:relative;background:#000;border-radius:10px;overflow:hidden}#stage video{width:100%;display:block}#stage canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
#seek{position:relative;height:26px;margin-top:8px;cursor:pointer;touch-action:none;user-select:none}
#seek .track{position:absolute;left:0;right:0;top:11px;height:4px;border-radius:2px;background:#dfe2e6}
#seek:hover .track{top:10px;height:6px}
#seek .fill{position:absolute;left:0;top:0;bottom:0;border-radius:2px;background:var(--ink)}
#seek .mk{position:absolute;top:-4px;width:2px;height:calc(100% + 8px);border-radius:1px;transform:translateX(-1px)}
#seek .thumb{position:absolute;top:13px;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:var(--ink);box-shadow:0 0 0 3px #fff}
#seek .tip{position:absolute;bottom:26px;transform:translateX(-50%);background:var(--ink);color:#fff;font-size:12px;padding:2px 7px;border-radius:5px;white-space:nowrap;display:none;pointer-events:none}
#seek:hover .tip,#seek.drag .tip{display:block}
#stage video{cursor:pointer}
.controls{display:flex;gap:8px;align-items:center;margin-top:10px;flex-wrap:wrap}
button{font:inherit;border:1px solid var(--line);background:#fff;border-radius:7px;padding:5px 11px;cursor:pointer}button:hover{background:#f2f3f5}button.on{background:var(--ink);color:#fff;border-color:var(--ink)}
.now{margin-left:auto;color:var(--mute);font-variant-numeric:tabular-nums}
#tl{margin-top:16px;overflow-x:auto;padding-bottom:6px}#tl table{border-collapse:separate;border-spacing:1px}
#tl td{width:11px;height:20px;padding:0;border-radius:2px;cursor:pointer}#tl td.lab{width:auto;padding-right:8px;color:var(--mute);cursor:default;white-space:nowrap;font-size:12px}
#tl td.bar{border-left:2px solid #fff}#tl tr.ticks td{height:14px;font-size:10px;color:var(--mute);cursor:default}
td.s0{background:var(--ok)}td.s1{background:var(--slight)}td.s2{background:var(--off)}td.sn{background:var(--none)}td.mv{background:var(--move);box-shadow:inset 0 0 0 1px var(--line)}
td.cur{outline:2px solid var(--ink)}td.sel{opacity:1}
.legend{display:flex;gap:14px;color:var(--mute);font-size:12px;margin-top:8px;flex-wrap:wrap}.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}
.side{display:flex;flex-direction:column;gap:14px}
.m-row{display:flex;gap:8px;align-items:flex-start;padding:6px 0;border-top:1px solid var(--line)}.m-row:first-of-type{border-top:0}
.dot{width:10px;height:10px;border-radius:50%;margin-top:6px;flex:none}.why{color:var(--mute);font-size:13px}
.chip{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:3px 10px;margin:0 6px 6px 0;cursor:pointer;background:#fff}.chip:hover{background:#f2f3f5}
.members{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px;padding:0 28px 28px;max-width:1500px;margin:0 auto}
.members .card{cursor:pointer}.members .card.sel{border-color:var(--ink)}
.bars{display:flex;height:8px;border-radius:4px;overflow:hidden;margin:6px 0}.bars span{display:block}
small{color:var(--mute)}.note{font-size:12px;color:var(--mute);margin-top:8px}
</style></head><body>
<header><h1>__TITLE__</h1><span class="meta" id="meta"></span><a href="../index.html">← 전체 목록</a></header>
<main>
 <section>
  <div id="stage"><video id="v" src="__VIDEO__" preload="auto" playsinline></video><canvas id="cv"></canvas></div>
  <div id="seek" title="클릭하거나 끌어서 이동 · 빨강/노랑 눈금은 지적된 카운트"><div class="track"><div class="fill" id="fill"></div><div id="marks"></div></div><div class="thumb" id="thumb"></div><div class="tip" id="tip"></div></div>
  <div class="controls">
   <button id="play" style="min-width:86px">▶ 재생</button><button data-rate="0.5">0.5×</button><button data-rate="1" class="on">1×</button>
   <button id="prev">← 이전 지적</button><button id="next">다음 지적 →</button><button id="loop">이 카운트 반복</button><button id="skel">관절: 전원</button>
   <span class="now" id="now"></span>
  </div>
  <div id="tl"></div>
  <div class="legend"><span><i style="background:var(--ok)"></i>괜찮음</span><span><i style="background:var(--slight)"></i>조금 다름</span><span><i style="background:var(--off)"></i>틀림</span><span><i style="background:var(--none)"></i>채점 안 함 (가림·추적 끊김·별도 파트)</span><span><i style="background:#fff;box-shadow:inset 0 0 0 1px var(--line)"></i>움직이는 카운트 (타이밍만)</span></div>
 </section>
 <aside class="side">
  <div class="card" id="candcard" style="display:none"><h2>별도 파트일 수 있는 8카운트</h2><div id="cands"></div><div class="note">한 사람이 8카운트 내내 다른 동작을 했습니다. 맡은 파트라면 '별도 파트', 실수라면 '실수'를 눌러주세요. 다음 평가부터 반영됩니다.</div><span class="note" id="rmsg"></span></div>
  <div class="card"><h2>먼저 볼 곳</h2><div id="top"></div><div class="note">틀림·조금 다름이 많은 8카운트 순서입니다.</div></div>
  <div class="card"><h2 id="mhead">이 순간</h2><div id="moment"><small>타임라인 칸을 누르면 그 카운트의 착지 순간으로 갑니다.</small></div></div>
  <div class="card"><h2>읽는 법</h2><div class="why">팀원끼리 비교한 결과입니다(팀 일치). 허용 범위는 이 팀이 평소 맞추는 정도로 정하고, 같은 부위가 연속 두 번 벗어나야 '틀림'입니다. 정석(정답 자세) 판정은 아직 검증 중이라 참고로만 보여줍니다. 영상 위 흰 선은 자세 추정 결과이고, 착지 순간에 그룹과 다른 부위만 노랑·빨강으로 칠합니다. 흰 선이 실제 몸과 어긋나 있으면 그 판정은 추정 오류일 수 있습니다.<details style="margin-top:6px"><summary>부위별 허용 범위</summary><div id="bands"></div></details></div></div>
 </aside>
</main>
<div class="members" id="members"></div>
<script>
const D = __DATA__;
const E = D.eval, M = E.members, rows = E.per_count, v = document.getElementById('v'), cv = document.getElementById('cv'), cx = cv.getContext('2d');
const COL = ['#5f9f6e', '#d99a2b', '#c9443c'], PART = {'upper arm':'위팔','forearm':'아래팔','hand':'손','thigh':'허벅지','shin':'정강이'};
let sel = 0, loopT = null, curRow = -1, skelMode = 0;  // 0 everyone, 1 selected member, 2 off
const ko = s => { if (!s) return ''; if (s.startsWith('wrong side')) return '좌우를 반대로 함';
  let m = s.match(/^([LR]) (upper arm|forearm|hand|thigh|shin|arm plane) ?([\d.]+)?/); if (!m) return s;
  const side = m[1] === 'L' ? '왼' : '오른', part = m[2] === 'arm plane' ? '팔이 몸 평면에서 앞뒤로' : (PART[m[2]] + '이 그룹과');
  return `${side} ${part} ${m[3] ? m[3] + '° ' : ''}다름`; };
const pat = p => { if (!p) return '움직이는 카운트 — 타이밍만 봅니다';
  if (p.startsWith('unison')) return '전원 같은 동작'; if (p.startsWith('outlier')) return `#${p.split(' ')[1]}만 다른 동작`;
  if (p.includes('groups')) return '의도된 그룹 동작 (' + p.split('groups ')[1] + ')'; if (p.startsWith('unclear')) return '그룹 판단 불가 — 채점 안 함'; return p; };
document.getElementById('meta').textContent = `${M}명 · ${E.bpm} BPM · 정지 카운트 ${E.hold_counts}/${E.counts}`;
document.getElementById('bands').innerHTML = Object.entries(E.bands_deg).map(([k, b]) => `${PART[k] || (k === 'arm plane' ? '팔 앞뒤' : k)}: ${b[0]}°까지 괜찮음, ${b[1]}° 넘으면 틀림`).join('<br>');
// timeline
const tl = document.getElementById('tl'), tb = document.createElement('table'), cells = [];
const tick = document.createElement('tr'); tick.className = 'ticks'; tick.appendChild(Object.assign(document.createElement('td'), {className: 'lab'}));
rows.forEach((r, i) => { const td = document.createElement('td'); if (r.count === 1) { td.textContent = r.bar; td.className = 'bar'; } tick.appendChild(td); });
tb.appendChild(tick);
for (let m = 0; m < M; m++) { const tr = document.createElement('tr'); const lab = document.createElement('td'); lab.className = 'lab'; lab.textContent = '#' + (m + 1); tr.appendChild(lab); cells.push([]);
  rows.forEach((r, i) => { const td = document.createElement('td'); const s = r.hold ? r.status[m] : undefined;
    td.className = (s === undefined ? 'mv' : s === null ? 'sn' : 's' + s) + (r.count === 1 ? ' bar' : '');
    td.title = `${r.bar}-${r.count} #${m + 1} ` + (r.hold ? (r.worst && r.worst[m] ? ko(r.worst[m]) : (s === null ? '채점 안 함' : '괜찮음')) : '움직이는 카운트');
    td.onclick = () => { sel = m; go(i); }; tr.appendChild(td); cells[m].push(td); }); tb.appendChild(tr); }
tl.appendChild(tb);
// top bars
const score = {}; rows.forEach(r => { if (!r.hold) return; r.status.forEach(s => { if (s) score[r.bar] = (score[r.bar] || 0) + (s === 2 ? 3 : 1); }); });
document.getElementById('top').innerHTML = Object.entries(score).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([b]) => `<span class="chip" data-bar="${b}">${b}번째 8카운트</span>`).join('') || '<small>지적 없음</small>';
document.querySelectorAll('.chip').forEach(c => c.onclick = () => { const i = rows.findIndex(r => r.bar == c.dataset.bar); go(i, true); });
// members
const ms = document.getElementById('members');
E.members_summary.forEach((s, m) => { let n = [0, 0, 0], g = 0; rows.forEach(r => { if (r.hold && r.status[m] !== null) { n[r.status[m]]++; g++; } });
  const hab = E.habits.filter(h => h.member === m + 1).sort((a, b) => (b.kind === 'repeated') - (a.kind === 'repeated') || b.deg - a.deg).slice(0, 2)
    .map(h => `${ko(h.segment + ' ' + h.deg)} (${h.kind === 'repeated' ? '반복되는 실수' : '버릇'}, ${h.counts}카운트)`).join('<br>');
  const circ = (E.technique?.arm_circles || []).flatMap(e => e.members.filter(x => x.member === m + 1 && x.flags.length).map(x => x.flags.join(', ')));
  const ob = (E.own_part_bars || {})[String(m + 1)] || [], own = ob.length || (E.own_part_members || []).includes(m + 1);
  const c = document.createElement('div'); c.className = 'card'; c.innerHTML = `<h2>#${m + 1}${own ? ` · 별도 파트 ${ob.length ? ob.length + '개 8카운트' : ''} 채점 제외` : ''}</h2>
   <div class="bars">${[0, 1, 2].map(k => `<span style="width:${g ? 100 * n[k] / g : 0}%;background:${['var(--ok)', 'var(--slight)', 'var(--off)'][k]}"></span>`).join('')}</div>
   <small>채점 ${g}카운트 · 괜찮음 ${n[0]} · 조금 ${n[1]} · 틀림 ${n[2]}</small>
   <div class="why">타이밍: 팀보다 ${s.vs_group_ms.median > 0 ? '늦게' : '빠르게'} ${Math.abs(s.vs_group_ms.median)}ms (편차 ${s.vs_group_ms.spread}ms)${hab ? '<br>' + hab : ''}${circ.length ? '<br>팔 돌리기: ' + circ.length + '회 지적 (' + [...new Set(circ)].join(', ') + ')' : ''}</div>`;
  c.onclick = () => { sel = m; refresh(); }; ms.appendChild(c); });
function go(i, keepSel) { if (i < 0) return; curRow = i; const t = rows[i].t; loopT = null; v.currentTime = Math.max(0, t - 0.8); v.play(); stopAt = t; refresh(); }
let stopAt = null;
function moment() { const r = rows[curRow]; if (!r) return;
  document.getElementById('mhead').textContent = `이 순간 · ${r.bar}번째 8카운트의 ${r.count}`;
  let h = `<div class="why" style="margin-bottom:6px">${pat(r.hold ? r.pattern : null)}</div>`;
  const hits = (r.hit_ms || []).filter(x => x !== null).sort((a, b) => a - b), med = hits.length >= 2 ? hits[Math.floor(hits.length / 2)] : null;
  for (let m = 0; m < M; m++) { const s = r.hold ? r.status[m] : undefined, ms = (r.hit_ms && r.hit_ms[m] !== null && med !== null) ? r.hit_ms[m] - med : null;
    const col = s === undefined ? '#ccc' : s === null ? '#ddd' : COL[s];
    const txt = s === undefined ? '' : s === null ? '채점 안 함' : s === 0 ? '괜찮음' : ko(r.worst[m]) || (s === 1 ? '조금 다름' : '틀림');
    const std = r.standard_worst && r.standard_worst[m] ? `<br><small>정석 참고(검증 전): ${r.standard_worst[m]}</small>` : '';
    h += `<div class="m-row" style="cursor:pointer" onclick="sel=${m};refresh()"><span class="dot" style="background:${col}"></span><div><b>#${m + 1}</b> ${txt}${ms !== null && Math.abs(ms) >= 67 ? ` <small>· 팀보다 ${ms > 0 ? ms + 'ms 늦게' : -ms + 'ms 빨리'} 도착</small>` : ''}${r.timing_vs_pose && r.timing_vs_pose[m] && r.timing_vs_pose[m].startsWith('timing_shift') ? ' <small>· 자세보다 타이밍 문제</small>' : ''}${std}</div></div>`; }
  document.getElementById('moment').innerHTML = h; }
function refresh() { cells.forEach((row, m) => row.forEach((td, i) => td.classList.toggle('cur', i === curRow && m === sel)));
  document.querySelectorAll('.members .card').forEach((c, m) => c.classList.toggle('sel', m === sel)); moment(); draw(); }
const flagged = rows.map((r, i) => r.hold && r.status.some(s => s) ? i : -1).filter(i => i >= 0);
document.getElementById('next').onclick = () => go(flagged.find(i => i > curRow) ?? flagged[0]);
document.getElementById('prev').onclick = () => go([...flagged].reverse().find(i => i < curRow) ?? flagged[flagged.length - 1]);
document.getElementById('loop').onclick = () => { if (curRow < 0) return; loopT = rows[curRow].t; stopAt = null; v.currentTime = loopT - 0.8; v.play(); };
const togglePlay = () => { stopAt = null; loopT = null; v.paused ? v.play() : v.pause(); };
document.getElementById('play').onclick = togglePlay;
v.addEventListener('click', togglePlay);
v.addEventListener('play', () => document.getElementById('play').textContent = '❚❚ 일시정지');
v.addEventListener('pause', () => document.getElementById('play').textContent = '▶ 재생');
// YouTube-style seek bar over the analysed part of the video
const SK = document.getElementById('seek'), SA = D.t0, SB = D.t0 + D.skel.length / D.fps;
const fmt = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const frac = t => Math.min(1, Math.max(0, (t - SA) / (SB - SA)));
document.getElementById('marks').innerHTML = rows.map(r => { const w = r.hold ? Math.max(...r.status.map(x => x ?? -1)) : -1;
  return w >= 1 ? `<div class="mk" style="left:${(frac(r.t) * 100).toFixed(3)}%;background:${COL[w]};opacity:${w === 2 ? 1 : .55}"></div>` : ''; }).join('');
const tAt = e => { const b = SK.getBoundingClientRect(); return SA + Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)) * (SB - SA); };
const tipAt = (e, t) => { const tip = document.getElementById('tip'), b = SK.getBoundingClientRect();
  let ri = -1, best = 1e9; rows.forEach((r, i) => { const d = Math.abs(r.t - t); if (d < best) { best = d; ri = i; } });
  tip.textContent = fmt(t) + (ri >= 0 ? ` · ${rows[ri].bar + 1}번째 8카운트의 ${rows[ri].count}` : ''); tip.style.left = (e.clientX - b.left) + 'px'; };
let dragging = false, wasPlaying = false;
SK.addEventListener('pointerdown', e => { dragging = true; wasPlaying = !v.paused; v.pause(); stopAt = null; loopT = null; SK.setPointerCapture(e.pointerId); SK.classList.add('drag');
  const t = tAt(e); v.currentTime = t; tipAt(e, t); });
SK.addEventListener('pointermove', e => { const t = tAt(e); tipAt(e, t); if (dragging) v.currentTime = t; });
SK.addEventListener('pointerup', e => { if (!dragging) return; dragging = false; SK.classList.remove('drag'); if (wasPlaying) v.play(); });
function seekUI() { const f = frac(v.currentTime) * 100; document.getElementById('fill').style.width = f + '%'; document.getElementById('thumb').style.left = f + '%'; }
document.addEventListener('keydown', e => { if (e.target.tagName === 'INPUT') return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') { e.preventDefault(); stopAt = null;
    v.currentTime = Math.min(SB, Math.max(SA, v.currentTime + (e.code === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 5 : D.eval.beat_s))); }
  else if (e.key === ',' || e.key === '.') { v.pause(); v.currentTime += (e.key === ',' ? -1 : 1) / D.fps; } });
document.querySelectorAll('[data-rate]').forEach(b => b.onclick = () => { v.playbackRate = +b.dataset.rate; document.querySelectorAll('[data-rate]').forEach(x => x.classList.toggle('on', x === b)); });
const BONES = [[1,3],[3,5],[2,4],[4,6],[1,2],[7,8],[1,7],[2,8],[7,9],[9,11],[8,10],[10,12]];
function segBones(name) {  // eval part name -> bones (indices into the 13 stored points)
  const side = name[0], L = side === 'L', sh = L ? 1 : 2, el = L ? 3 : 4, wr = L ? 5 : 6, hp = L ? 7 : 8, kn = L ? 9 : 10, an = L ? 11 : 12;
  const part = name.slice(2).replace(/ \d+deg$/, '');
  return {'upper arm': [[sh, el]], 'forearm': [[el, wr]], 'hand': [[el, wr]], 'arm plane': [[sh, el], [el, wr]],
          'thigh': [[hp, kn]], 'shin': [[kn, an]]}[part] || [];
}
document.getElementById('skel').onclick = e => { skelMode = (skelMode + 1) % 3; e.target.textContent = '관절: ' + ['전원', '선택한 사람', '끄기'][skelMode]; };
function draw() { const W = cv.clientWidth, H = cv.clientHeight; if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  cx.clearRect(0, 0, W, H); const fi = Math.round((v.currentTime - D.t0) * D.fps); if (fi < 0 || fi >= D.skel.length) return;
  const f = D.skel[fi], P = 13; let ri = -1, best = 0.2; rows.forEach((r, i) => { const d = Math.abs(r.t - v.currentTime); if (d < best) { best = d; ri = i; } });
  const r = ri >= 0 && rows[ri].hold ? rows[ri] : null; cx.lineCap = 'round';
  for (let m = 0; m < M; m++) { const o = m * P * 2; if (f[o + 2] < 0) continue; const X = k => f[o + 2 * k] / 1000 * W, Y = k => f[o + 2 * k + 1] / 1000 * H;
    const has = k => f[o + 2 * k] >= 0, line = (a, b) => { if (!has(a) || !has(b)) return; cx.beginPath(); cx.moveTo(X(a), Y(a)); cx.lineTo(X(b), Y(b)); cx.stroke(); };
    if (skelMode === 0 || (skelMode === 1 && m === sel)) {
      const me = m === sel; cx.strokeStyle = me ? 'rgba(255,255,255,.95)' : 'rgba(255,255,255,.7)'; cx.lineWidth = me ? 3 : 2;
      BONES.forEach(([a, b]) => line(a, b));
      cx.fillStyle = me ? '#fff' : 'rgba(255,255,255,.8)'; for (let k = 1; k < P; k++) if (has(k)) { cx.beginPath(); cx.arc(X(k), Y(k), me ? 3 : 2.2, 0, 7); cx.fill(); }
      // the parts that differ from the group at this count, in their verdict colour
      if (r && r.status[m]) { const parts = r.parts ? r.parts[m] || {} : {};
        if (r.worst[m] && r.worst[m].startsWith('wrong side')) { parts['L arm plane'] = r.status[m]; parts['R arm plane'] = r.status[m]; }
        else if (r.worst[m] && !Object.keys(parts).length) parts[r.worst[m]] = r.status[m];
        Object.entries(parts).forEach(([n, st]) => { cx.strokeStyle = COL[st]; cx.lineWidth = me ? 6 : 5; segBones(n).forEach(([a, b]) => line(a, b)); }); } }
    const hx = has(0) ? X(0) : (X(1) + X(2)) / 2, hy = (has(0) ? Y(0) : Y(1)) - 26;
    cx.fillStyle = m === sel ? '#1d1f22' : 'rgba(255,255,255,.9)'; cx.beginPath(); cx.arc(hx, hy, 11, 0, 7); cx.fill();
    cx.fillStyle = m === sel ? '#fff' : '#1d1f22'; cx.font = '600 12px system-ui'; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(m + 1, hx, hy + 1); } }
v.addEventListener('timeupdate', () => { const t = v.currentTime; if (stopAt !== null && t >= stopAt) { v.pause(); v.currentTime = stopAt; stopAt = null; }
  if (loopT !== null && t >= loopT + 0.5) v.currentTime = loopT - 0.8;
  let ri = -1, best = 0.25; rows.forEach((r, i) => { const d = Math.abs(r.t - t); if (d < best) { best = d; ri = i; } });
  if (ri >= 0 && ri !== curRow) { curRow = ri; refresh(); }
  document.getElementById('now').textContent = `${fmt(t)} / ${fmt(SB)} · 스페이스 재생 · ←→ 한 박 · Shift 5초 · , . 한 프레임`; });
// separate-part candidates: a reviewer decides between "their own part" and "a mistake"
const ROLES = {own_part: {...(D.roles || {}).own_part}, not_own_part: {...(D.roles || {}).not_own_part}};
function drawCands() { const cs = E.own_part_candidates || []; if (!cs.length) return; document.getElementById('candcard').style.display = 'block';
  document.getElementById('cands').innerHTML = cs.map((c, k) => { const mk = (ROLES.own_part[c.member] || []).includes(c.bar) ? 'own' : (ROLES.not_own_part[c.member] || []).includes(c.bar) ? 'not' : '';
    return `<div class="m-row"><span class="chip" data-go="${k}">#${c.member} · ${c.bar + 1}번째 8카운트</span><button data-k="${k}" data-v="own" class="${mk === 'own' ? 'on' : ''}">별도 파트</button><button data-k="${k}" data-v="not" class="${mk === 'not' ? 'on' : ''}">실수</button></div>`; }).join('');
  document.querySelectorAll('#cands [data-go]').forEach(e => e.onclick = () => { const c = cs[+e.dataset.go]; sel = c.member - 1;
    const i = rows.findIndex(r => r.bar === c.bar && r.hold); if (i >= 0) go(i); });
  document.querySelectorAll('#cands [data-v]').forEach(e => e.onclick = async () => { const c = cs[+e.dataset.k], key = String(c.member);
    for (const kind of ['own_part', 'not_own_part']) ROLES[kind][key] = (ROLES[kind][key] || []).filter(b => b !== c.bar);
    ROLES[e.dataset.v === 'own' ? 'own_part' : 'not_own_part'][key].push(c.bar);
    const msg = document.getElementById('rmsg');
    try { const r = await fetch('/api/roles?w=' + encodeURIComponent(D.wid), {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(ROLES)});
      if (!r.ok) throw new Error(r.status); msg.textContent = '저장했습니다. 다음 평가 실행 때 반영됩니다.'; }
    catch (err) { msg.textContent = '저장하려면 review_page.py --serve 로 열어주세요.'; }
    drawCands(); }); }
drawCands();
(function tickDraw() { draw(); seekUI(); requestAnimationFrame(tickDraw); })();
</script></body></html>"""

GEN_HTML = r"""<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><title>__TITLE__</title>
<style>
body{margin:0;font:14px/1.5 Pretendard,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;color:#1d1f22;background:#fafaf9}
header{display:flex;align-items:baseline;gap:16px;padding:18px 28px;border-bottom:1px solid #e4e6ea;background:#fff}header h1{font-size:18px;margin:0}header a{margin-left:auto;color:#6b7078;text-decoration:none}
main{display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:20px;padding:20px 28px;max-width:1500px;margin:0 auto}
video{width:100%;border-radius:10px;background:#eee}.card{background:#fff;border:1px solid #e4e6ea;border-radius:10px;padding:14px 16px}
.u{padding:7px 0;border-top:1px solid #e4e6ea;cursor:pointer}.u:first-child{border-top:0}.u:hover{background:#f6f7f8}.u b{font-variant-numeric:tabular-nums}.u small{color:#6b7078}.u.cur{background:#f0f1f3}
.stats{color:#6b7078;margin-top:10px}
</style></head><body>
<header><h1>__TITLE__</h1><span style="color:#6b7078">__HOW__</span><a href="../index.html">← 전체 목록</a></header>
<main><section><video id="v" src="__VIDEO__" controls></video><div class="stats" id="st"></div><div class="card" id="nowcard" style="margin-top:14px;display:none"></div></section>
<aside class="card" id="units"></aside></main>
<script>
const R = __DATA__, v = document.getElementById('v'), us = document.getElementById('units');
const half = (60 / (R.bpm || 120)) * 4;
document.getElementById('st').textContent = `${R.bars}마디 · ${R.members}명 · 정지 카운트 비중 ${R.hold_share ?? '-'} (실제 영상 ${R.data_hold_share ?? '-'}) · 서로 다른 원본 ${R.distinct_sources ?? '-'}개`;
const W8 = R.unit_counts === 8;
const MODE = {C: '실제 8카운트 이어붙이기(C)', E: '동작 사전 기반(E)'};
if (W8) document.getElementById('st').textContent = `${R.bars}마디 · ${R.members}명 · ${MODE[R.mode] || ''} · 서로 다른 동작 ${R.distinct_moves}개 · 연결 지점 자세 차이 평균 ${R.mean_join_gap} (토르소 길이)`;
const KO = {'start meets the previous end': '앞 동작 끝 자세와 잘 이어져서', 'seen next in the songs': '실제 안무에서 이 순서로 나와서',
  'section repeats': '노래의 같은 구간이 다시 나와서', 'phrase continues': '항상 이어서 추는 묶음이라서'};
const unitText = (u, i) => W8
  ? `<b>${i + (R.first_bar ?? 1)}마디</b> ${u.move ? u.move + (u.name ? ' ' + u.name : '') : '한 번만 나온 8카운트'}<br>${(u.lines || []).map((l, k) => `<small>${k + 1}</small> ${l}`).join('<br>')}<br><small>원본 ${u.source.alias} #${u.source.member} ${u.source.bar + 1}번째 8카운트${u.why ? ' · 고른 이유: ' + (KO[u.why] || u.why) : ''}</small>`
  : null;
R.units.forEach((u, i) => { const d = document.createElement('div'); d.className = 'u';
  if (W8) { d.innerHTML = unitText(u, i); d.onclick = () => { v.currentTime = R.t_units[i]; v.play(); }; us.appendChild(d); return; }
  d.innerHTML = `<b>${Math.floor(i / 2) + (R.first_bar ?? 1)}-${i % 2 ? 5 : 1}</b> ${u.moves.map(m => m.replace(/ \+ /g, ' · ')).join(' → ')}<br><small>원본 ${u.source.alias} #${u.source.member} ${u.source.bar}마디${u.mirrored ? ' · 좌우 반전' : ''}${u.verified_counts !== undefined ? ' · 평가로 확인된 카운트 ' + u.verified_counts + '/4' : ''}</small>`;
  d.onclick = () => { v.currentTime = (R.t_units ? R.t_units[i] : i * half); v.play(); }; us.appendChild(d); });
v.addEventListener('timeupdate', () => { const i = R.t_units ? R.t_units.filter(t => t <= v.currentTime + 1e-3).length - 1 : Math.floor(v.currentTime / half);
  [...us.children].forEach((c, k) => c.classList.toggle('cur', k === i));
  if (W8 && i >= 0) { const nc = document.getElementById('nowcard'), u = R.units[i], n = R.units[i + 1];
    const cnt = Math.min(8, Math.max(1, Math.floor((v.currentTime - R.t_units[i]) / ((R.t_units[1] - R.t_units[0]) / 8)) + 1));
    nc.style.display = 'block';
    nc.innerHTML = `<div style="color:#6b7078;font-size:12px">지금 · ${i + (R.first_bar ?? 1)}마디의 ${cnt}</div><div style="font-size:17px;font-weight:600;margin:2px 0 6px">${(u.lines || [])[cnt - 1] || ''}</div>`
      + `<div style="color:#6b7078;font-size:12px">다음 마디</div><div>${n ? (n.move || '한 번만 나온 8카운트') + ' · ' + ((n.lines || [])[0] || '') + ' …' : '끝'}</div>`; } });
</script></body></html>"""


def write_eval_page(wid: str, out_root: Path, alias: dict[str, str]) -> tuple[str, Path]:
    vid = wid.rsplit("_", 1)[0]
    name = alias.get(vid, wid)
    title = clip_labels().get(vid, name)
    data = page_data(wid)
    out = out_root / name
    out.mkdir(parents=True, exist_ok=True)
    video = Path(os.path.relpath(media_root() / "corpus" / f"{vid}.mp4", out)).as_posix()
    html = (HTML.replace("__TITLE__", f"평가 · {title}").replace("__VIDEO__", video)
            .replace("__DATA__", json.dumps(data, ensure_ascii=False, separators=(",", ":"))))
    (out / "index.html").write_text(html, encoding="utf-8")
    ev = data["eval"]
    (out / "label.json").write_text(json.dumps({"title": title, "wid": wid, "members": ev.get("members"),
                                                "seconds": round(len(data["skel"]) / data["fps"])}, ensure_ascii=False),
                                    encoding="utf-8")
    return name, out / "index.html"


def write_gen_page(gen_dir: Path, out_root: Path, alias: dict[str, str]) -> Path | None:
    rj = gen_dir / "routine.json"
    if not (rj.exists() and (gen_dir / "preview.mp4").exists()):
        return None
    r = json.loads(rj.read_text(encoding="utf-8"))
    if "units" not in r or not all("moves" in u or "lines" in u for u in r["units"]):
        return None
    for u in r["units"]:
        s = u.get("source", {})
        vid = str(s.get("clip", "")).rsplit("_", 1)[0]
        s["alias"] = " · ".join(clip_labels().get(vid, alias.get(vid, "?")).split(" · ")[:3])
        s.pop("clip", None)
    audio = r.get("audio")
    ap = next((q for q in (work_root() / "audio" / str(audio), media_root() / str(audio)) if audio and q.exists()), None)
    if ap:
        a = json.loads(ap.read_text(encoding="utf-8"))
        beats = a.get("beats") or a.get("audio", {}).get("beats")
        if beats and len(beats) > 1:
            r["bpm"] = round(60 / float(np.median(np.diff(beats))), 1)
    title, how = gen_label(gen_dir.name, r, clip_labels())
    r["label"], r["how"] = title, how
    r.pop("audio", None)
    out = out_root / f"gen-{gen_dir.name}"
    out.mkdir(parents=True, exist_ok=True)
    video = Path(os.path.relpath(gen_dir / "preview.mp4", out)).as_posix()
    html = (GEN_HTML.replace("__TITLE__", f"생성 · {title}").replace("__HOW__", how).replace("__VIDEO__", video)
            .replace("__DATA__", json.dumps(r, ensure_ascii=False)))
    (out / "index.html").write_text(html, encoding="utf-8")
    (out / "label.json").write_text(json.dumps({"title": title, "how": how, "mode": r.get("mode")}, ensure_ascii=False),
                                    encoding="utf-8")
    return out / "index.html"


MOVES_HTML = r"""<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><title>동작 사전 검수</title>
<style>
:root{--ink:#1d1f22;--mute:#6b7078;--line:#e4e6ea;--bg:#fafaf9}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 Pretendard,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;color:var(--ink);background:var(--bg)}
header{display:flex;align-items:baseline;gap:16px;padding:18px 28px;border-bottom:1px solid var(--line);background:#fff}
header h1{font-size:18px;margin:0}header .meta{color:var(--mute)}header a{margin-left:auto;color:var(--mute);text-decoration:none}
main{display:grid;grid-template-columns:300px minmax(0,1fr);gap:20px;padding:20px 28px;max-width:1500px;margin:0 auto}
.card{background:#fff;border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.card h2{font-size:13px;font-weight:650;margin:0 0 10px;color:var(--mute)}
.list .it{padding:9px 10px;border-radius:8px;cursor:pointer;border:1px solid transparent}.list .it:hover{background:#f4f5f6}
.list .it.cur{border-color:var(--ink);background:#fff}.list .it b{font-variant-numeric:tabular-nums}.list .it small{display:block;color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.st{display:inline-block;font-size:11px;border-radius:999px;padding:0 7px;margin-left:6px;border:1px solid var(--line);color:var(--mute)}
.st.approved{background:#e7f2ea;border-color:#bcd9c4;color:#2f6b40}.st.excluded{background:#f6e6e4;border-color:#e3bcb7;color:#8a3a31}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:14px}video{width:100%;border-radius:10px;background:#111;display:block}
.cap{color:var(--mute);font-size:12px;margin-top:4px}
.counts{display:grid;grid-template-columns:28px 1fr;gap:4px 10px;margin:0}.counts dt{color:var(--mute);text-align:right;font-variant-numeric:tabular-nums}.counts dd{margin:0}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:8px 0}label{color:var(--mute);min-width:70px}
input[type=text],select,textarea{font:inherit;border:1px solid var(--line);border-radius:7px;padding:5px 9px;background:#fff}input[type=text]{width:260px}textarea{width:100%;height:54px}
button{font:inherit;border:1px solid var(--line);background:#fff;border-radius:7px;padding:5px 11px;cursor:pointer}button:hover{background:#f2f3f5}button.on{background:var(--ink);color:#fff;border-color:var(--ink)}
.chip{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:2px 10px;margin:0 6px 6px 0;cursor:pointer;background:#fff}.chip:hover{background:#f2f3f5}
.msg{color:var(--mute);font-size:12px;margin-left:8px}.grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:14px}
</style></head><body>
<header><h1>동작 사전 검수</h1><span class="meta" id="meta"></span><a href="../index.html">← 전체 목록</a></header>
<main>
 <aside class="card list"><h2>반복해서 나온 8카운트 동작</h2><div id="list"></div><p class="cap">영상들에서 두 번 이상 같은 8카운트를 춘 구간만 모았습니다. 이름은 비어 있습니다: 동아리에서 부르는 이름을 적어주세요.</p></aside>
 <section>
  <div class="pair">
   <div><video id="ab" muted loop playsinline controls></video><div class="cap">왼쪽: 원본 영상(가장 전형적인 수행) · 오른쪽: 같은 사람·같은 카운트를 3D로 복원</div></div>
   <div><video id="src" playsinline controls></video><div class="cap" id="srccap">아래 '나온 곳'을 누르면 원본 영상의 그 8카운트를 반복 재생합니다.</div></div>
  </div>
  <div class="grid2">
   <div class="card"><h2 id="title"></h2><dl class="counts" id="counts"></dl><p class="cap" id="facts"></p></div>
   <div class="card"><h2>검수</h2>
    <div class="row"><label>이름</label><input type="text" id="name" placeholder="예: 동아리에서 부르는 이름"></div>
    <div class="row"><label>상태</label><button data-s="unreviewed">미검수</button><button data-s="approved">승인</button><button data-s="excluded">제외</button></div>
    <div class="row"><label>합치기</label><select id="merge"><option value="">(같은 동작 아님)</option></select></div>
    <div class="row"><label>구간</label><select id="shift"><option value="0">그대로</option><option value="-4">4카운트 앞당김</option><option value="4">4카운트 늦춤</option></select><small>(기록만 됩니다. 생성에는 아직 반영 안 함)</small></div>
    <div class="row"><textarea id="note" placeholder="메모: 준비·실행·마무리 구분, 잘못 잘린 곳 등"></textarea></div>
    <div class="row"><button class="on" id="save">저장</button><span class="msg" id="msg"></span></div>
    <h2 style="margin-top:12px">나온 곳</h2><div id="occ"></div>
   </div>
  </div>
 </section>
</main>
<script>
const D = __DATA__;
const C = D.curation;  // {id: {name, status, merge_into, shift, note}}
let cur = null, loopA = null, loopB = null;
const src = document.getElementById('src'), ab = document.getElementById('ab');
const ST = {unreviewed: '미검수', approved: '승인', excluded: '제외'};
document.getElementById('meta').textContent = `동작 ${D.moves.length}개 · 같은 동작 기준 ${D.threshold} (토르소 길이)`;
function list() { document.getElementById('list').innerHTML = D.moves.map(m => { const c = C[m.id] || {}, st = c.status || 'unreviewed';
  return `<div class="it${m.id === cur ? ' cur' : ''}" data-id="${m.id}"><b>${m.id}</b> ${c.name ? c.name : ''}<span class="st ${st}">${ST[st]}</span>${c.merge_into ? `<span class="st">→ ${c.merge_into}</span>` : ''}<small>${m.occurrences.length}회 · ${m.description}</small></div>`; }).join('');
  document.querySelectorAll('.it').forEach(e => e.onclick = () => show(e.dataset.id)); }
function show(id) { cur = id; const m = D.moves.find(x => x.id === id), c = C[id] || {};
  ab.src = m.ab || ''; if (m.ab) ab.play().catch(() => {});
  document.getElementById('title').textContent = `${m.id} · 8카운트 · ${m.occurrences.length}회 나옴`;
  document.getElementById('counts').innerHTML = m.per_count.map((l, i) => `<dt>${i + 1}</dt><dd>${l}</dd>`).join('');
  const ft = {together: '모음', apart: '벌림'};
  document.getElementById('facts').innerHTML = `시작 발: ${ft[m.start.feet]} · 끝 발: ${ft[m.end.feet]}`
    + (m.mirror_of.length ? ` · 좌우 반대 동작: ${m.mirror_of.join(', ')}` : '')
    + (m.phrase ? ` · 항상 이어서 춤: ${m.phrase.join(' → ')}` : '')
    + ` · 다음에 나온 동작: ${Object.entries(m.next).map(([k, v]) => (k === '-' ? '(없음/다른 동작)' : k) + ' ' + v + '회').join(', ')}`
    + (m.rep_clean ? '' : ' · 대표 수행에 자세 추정이 불확실한 프레임이 조금 있음');
  document.getElementById('name').value = c.name || ''; document.getElementById('note').value = c.note || '';
  document.getElementById('shift').value = String(c.shift || 0);
  document.querySelectorAll('[data-s]').forEach(b => b.classList.toggle('on', b.dataset.s === (c.status || 'unreviewed')));
  const sel = document.getElementById('merge'); sel.innerHTML = '<option value="">(같은 동작 아님)</option>' + D.moves.filter(x => x.id !== id).map(x => `<option value="${x.id}">${x.id}에 합치기</option>`).join('');
  sel.value = c.merge_into || '';
  document.getElementById('occ').innerHTML = m.occurrences.map((o, i) => `<span class="chip" data-i="${i}">${o.alias} · ${o.bar + 1}번째 8카운트 · ${o.members.map(x => '#' + x).join(' ')}</span>`).join('');
  document.querySelectorAll('#occ .chip').forEach(e => e.onclick = () => { const o = m.occurrences[+e.dataset.i];
    if (!src.src.endsWith(o.video)) src.src = o.video; loopA = o.t0 - 0.3; loopB = o.t1 + 0.2;
    src.currentTime = loopA; src.play().catch(() => {}); document.getElementById('srccap').textContent = `${o.alias} · ${o.bar + 1}번째 8카운트 · 멤버 ${o.members.join(', ')} 가 같이 춘 구간을 반복 재생`; });
  list(); }
src.addEventListener('timeupdate', () => { if (loopB !== null && src.currentTime > loopB) src.currentTime = loopA; });
document.querySelectorAll('[data-s]').forEach(b => b.onclick = () => document.querySelectorAll('[data-s]').forEach(x => x.classList.toggle('on', x === b)));
document.getElementById('save').onclick = async () => {
  C[cur] = {name: document.getElementById('name').value.trim() || null, status: document.querySelector('[data-s].on').dataset.s,
            merge_into: document.getElementById('merge').value || null, shift: +document.getElementById('shift').value,
            note: document.getElementById('note').value.trim() || null};
  const msg = document.getElementById('msg');
  try { const r = await fetch('/api/curation', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({moves: C})});
    if (!r.ok) throw new Error(r.status); msg.textContent = '저장했습니다 (moves/curation.json)'; }
  catch (e) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({moves: C}, null, 1)], {type: 'application/json'}));
    a.download = 'curation.json'; a.click(); msg.textContent = '서버 없이 열어서 파일로 내려받았습니다. moves/ 폴더에 넣어주세요.'; }
  list(); };
show(D.moves[0].id);
</script></body></html>"""


def write_moves_page(out_root: Path, alias: dict) -> Path | None:
    dpath = work_root() / "moves" / "dictionary.json"
    if not dpath.exists():
        return None
    d = json.loads(dpath.read_text(encoding="utf-8"))
    labels = clip_labels()
    cpath = work_root() / "moves" / "curation.json"
    cur = json.loads(cpath.read_text(encoding="utf-8")).get("moves", {}) if cpath.exists() else {}
    out = out_root / "moves"
    out.mkdir(parents=True, exist_ok=True)
    phrase = {m: p["moves"] for p in d.get("phrases", []) for m in p["moves"]}
    moves = []
    for m in d["moves"]:
        clip = work_root() / "moves" / "clips" / m["id"] / "ab.mp4"
        occ = []
        for o in m["occurrences"]:
            vid = o["clip"].rsplit("_", 1)[0]
            occ.append({"alias": " · ".join(labels.get(vid, alias.get(vid, "?")).split(" · ")[:3]), "bar": o["bar"], "t0": o["t0"], "t1": o["t1"], "members": o["members"],
                        "video": Path(os.path.relpath(media_root() / "corpus" / f"{vid}.mp4", out)).as_posix()})
        moves.append({"id": m["id"], "description": m["description"], "per_count": m["per_count"], "start": m["start"],
                      "end": m["end"], "mirror_of": m["mirror_of"], "next": m["next"], "phrase": phrase.get(m["id"]),
                      "rep_clean": bool((m.get("representative") or {}).get("clean", True)),
                      "ab": Path(os.path.relpath(clip, out)).as_posix() if clip.exists() else None, "occurrences": occ})
    data = {"moves": moves, "curation": cur, "threshold": d["same_move_threshold"]}
    (out / "index.html").write_text(MOVES_HTML.replace("__DATA__", json.dumps(data, ensure_ascii=False)), encoding="utf-8")
    return out / "index.html"


def serve(port: int) -> None:
    """Local-only static server with HTTP range support (browsers need it to seek in a video)."""
    import http.server
    import re

    root = media_root()

    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **k):
            super().__init__(*a, directory=str(root), **k)

        def send_head(self):
            rng = self.headers.get("Range")
            path = Path(self.translate_path(self.path))
            m = re.match(r"bytes=(\d*)-(\d*)", rng or "")
            if not m or not path.is_file():
                return super().send_head()
            size = path.stat().st_size
            a = int(m.group(1)) if m.group(1) else max(0, size - int(m.group(2) or 0))
            b = int(m.group(2)) if m.group(1) and m.group(2) else size - 1
            b = min(b, size - 1)
            f = open(path, "rb")  # noqa: SIM115 -- returned to do_GET, which copies and closes it
            f.seek(a)
            self.send_response(206)
            self.send_header("Content-Type", self.guess_type(str(path)))
            self.send_header("Content-Range", f"bytes {a}-{b}/{size}")
            self.send_header("Content-Length", str(b - a + 1))
            self.send_header("Accept-Ranges", "bytes")
            self.end_headers()
            self._left = b - a + 1
            return f

        def copyfile(self, src, dst):
            left = getattr(self, "_left", None)
            if left is None:
                return super().copyfile(src, dst)
            while left > 0:
                buf = src.read(min(1 << 16, left))
                if not buf:
                    break
                dst.write(buf)
                left -= len(buf)

        def do_POST(self):
            # the only write: the move dictionary's review state, as JSON, into the private media folder
            # the only writes: review decisions, as JSON, into the private media folder
            from urllib.parse import parse_qs, urlparse
            u = urlparse(self.path)
            n = int(self.headers.get("Content-Length", 0))
            try:
                body = json.loads(self.rfile.read(min(n, 1 << 20)).decode("utf-8"))
            except Exception:  # noqa: BLE001 -- any bad request body is a 400
                self.send_error(400)
                return
            if u.path == "/api/curation" and isinstance(body.get("moves"), dict):
                target = work_root() / "moves" / "curation.json"
            elif u.path == "/api/roles" and all(isinstance(body.get(k), dict) for k in ("own_part", "not_own_part")):
                w = parse_qs(u.query).get("w", [""])[0]
                if not (w and "/" not in w and "\\" not in w and ".." not in w and (work_root() / w / "tracks.json").exists()):
                    self.send_error(400)
                    return
                target = work_root() / w / "roles.json"
            else:
                self.send_error(404)
                return
            target.write_text(json.dumps(body, ensure_ascii=False, indent=1), encoding="utf-8")
            self.send_response(200)
            self.end_headers()

        def log_message(self, *a):
            pass

    url = f"http://127.0.0.1:{port}/posebench/review/pages/index.html"
    print("serving", url, "(Ctrl+C to stop)")
    http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()


def write_index(out_root: Path) -> None:
    """The start page lists every page on disk (not only the ones built in this run), grouped and titled."""
    def lab(d: Path) -> dict:
        f = d / "label.json"
        return json.loads(f.read_text(encoding="utf-8")) if f.exists() else {"title": d.name}

    def li(href: str, title: str, sub: str) -> str:
        return f'<li><a href="{href}">{html_mod.escape(title)}</a><small>{html_mod.escape(sub)}</small></li>'

    pages = sorted(d for d in out_root.iterdir() if d.is_dir() and (d / "index.html").exists())
    evals = [d for d in pages if not d.name.startswith("gen-") and d.name != "moves"]
    gens = [d for d in pages if d.name.startswith("gen-")]
    ev = "".join(li(f"{d.name}/index.html", lab(d)["title"],
                    f"{lab(d).get('members', '?')}명 · 분석 구간 {lab(d).get('seconds', '?')}초" if "seconds" in lab(d) else "")
                 for d in evals)
    # newest first: base-style routines, then v3 / v2 / first versions; within each E, C, then 4-count ones
    order = {"E": 0, "C": 1}
    def gen_rank(d):
        n = d.name
        return 0 if "-base-" in n else 1 if n.startswith("gen-e-v3") else 2 if "-v2-" in n else 3
    gens.sort(key=lambda d: (gen_rank(d), order.get(lab(d).get("mode"), 2), d.name))
    gn = "".join(li(f"{d.name}/index.html", lab(d)["title"], lab(d).get("how", "")) for d in gens)
    mv = li("moves/index.html", "동작 사전 검수", "여러 번 나온 8카운트 동작: 이름 붙이기 · 승인 · 제외 · 합치기") \
        if (out_root / "moves" / "index.html").exists() else ""
    css = ('body{margin:0;font:15px/1.6 Pretendard,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;color:#1d1f22;background:#fafaf9}'
           'main{max-width:760px;margin:48px auto;padding:0 24px}h1{font-size:22px}h2{font-size:15px;color:#6b7078;margin:28px 0 6px}'
           'ul{list-style:none;padding:0;margin:0}li{background:#fff;border:1px solid #e4e6ea;border-radius:10px;padding:10px 16px;margin:8px 0}'
           'a{color:#1d1f22;font-weight:600;text-decoration:none;display:block}small{color:#6b7078}')
    (out_root / "index.html").write_text(
        f'<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>CheerSync 검토</title><style>{css}</style></head>'
        '<body><main><h1>CheerSync 검토</h1><p style="color:#6b7078">로컬 전용 페이지입니다. 영상은 이 컴퓨터의 비공개 폴더에서 읽습니다.</p>'
        f'<h2>1. 연습 영상 평가</h2><ul>{ev}</ul><h2>2. 동작 사전</h2><ul>{mv}</ul>'
        f'<h2>3. 생성된 안무 (위가 최신 방식)</h2><ul>{gn}</ul></main></body></html>', encoding="utf-8")
    print("index:", out_root / "index.html")


def main() -> None:
    if sys.argv[1:2] == ["--serve"]:
        serve(int(sys.argv[2]) if len(sys.argv) > 2 else 8765)
        return
    alias = aliases()
    root = work_root()
    out_root = root / "review" / "pages"
    wids = sys.argv[1:] or sorted(p.parent.name for p in root.glob(f"*/eval_{MODEL}.json"))
    evals = []
    for wid in wids:
        name, path = write_eval_page(wid, out_root, alias)
        evals.append((name, path))
        print("eval page:", path)
    gens = [p for p in (write_gen_page(g, out_root, alias) for g in sorted((root / "gen").iterdir()) if g.is_dir()) if p]
    for p in gens:
        print("generation page:", p)
    mp = write_moves_page(out_root, alias)
    if mp:
        print("moves page:", mp)
    write_index(out_root)


if __name__ == "__main__":
    main()
