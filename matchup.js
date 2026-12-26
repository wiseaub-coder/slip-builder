// EdgeBetz matchup check. Run on a propsmadness.com page.
// Input: picks = [{id, pid (PropsMadness player id), mid (tonight's match id), stat, dir}]
// Output: {id: {s: score -1..1 for the pick's side, f: [[label, rank, e], ...]}}  e: 1 helps an over, -1 hurts it, 0 neutral
// Ranks: 1 = opponent allows the least (tough), 30 = allows the most (easy). Pace: 1 = fastest.
// Uses the opponent's last-10-game ranks where PropsMadness has them; play types use season ranks.
async function edgebetzMatchup(picks, season = '2026-27', segment = 'last10matches') {
  const sc = r => (r - 15.5) / 14.5;
  const J = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
  const cache = {};
  const prof = async (pid, mid) => {
    if (cache[pid]) return cache[pid];
    const [ms, z, pt, st, seg] = await Promise.all([
      J(`/api/players/${pid}/match-statistics?seasonReference=current`),
      J(`/api/players/${pid}/points/shooting-zone?seasonReference=current`),
      J(`/api/players/${pid}/points/playtype?seasonReference=current`),
      J(`/api/players/${pid}/season/${season}/points/by-shot-type/regular`),
      J(`/api/team-rankings/season/current/by-match/${segment}/player/${pid}`)]);
    const rows = (ms && (ms.matchPlayerStatistics || ms)) || [];
    const row = rows.find(x => x.match && x.match.id === mid) || rows.find(x => !x.statistics) || {};
    // last-10 ranks (zones, shot types, pace, 3PA, assists, rebounds) override season ranks; play types stay season-long
    const l10 = (seg && seg.opponentRankings && seg.opponentRankings[String(mid || (row.match && row.match.id))]) || {};
    return (cache[pid] = { R: { ...(row.opponentStatistics || {}), ...l10 }, z: (z && z.points) || {}, pt: (pt && pt.points) || {}, st: (st && st.pointsByShotType) || {} });
  };
  const ZONES = [['restrictedArea', 'restrictedAreaPointsAllowed', 'At the rim'], ['inThePaint', 'inThePaintNonRAPointsAllowed', 'Paint (non-rim)'], ['midRange', 'midRangePointsAllowed', 'Mid-range'], ['leftCornerThree', 'leftCornerPointsAllowed', 'Left-corner 3s'], ['rightCornerThree', 'rightCornerPointsAllowed', 'Right-corner 3s'], ['aboveTheBreakThree', 'aboveTheBreakPointsAllowed', 'Above-break 3s']];
  const PLAYS = [['transition', 'Transition'], ['isolation', 'Isolation'], ['pickAndRollBallHandler', 'Pick-and-roll handler'], ['pickAndRollRollMan', 'Roll man'], ['postUp', 'Post-ups'], ['spotUp', 'Spot-ups'], ['handoff', 'Handoffs'], ['offScreen', 'Off screens'], ['putback', 'Putbacks'], ['freeThrows', 'Free throws']].map(([k, l]) => [k, k + 'PointsAllowed', l]);
  const SHOTS = [['catchAndShoot', 'catchAndShootPointsAllowed', 'Catch-and-shoot'], ['pullups', 'pullupsPointsAllowed', 'Pull-ups'], ['lessThanTenFeet', 'lessThanTenFeetPointsAllowed', 'Within 10 ft']];
  // share-weighted average of sc(rank); also returns factor candidates
  const W = (items, R, share, noun = 'scoring') => {
    let ws = 0, s = 0; const fs = [];
    for (const [k, rk, lab] of items) { const sh = share(k); const r = R[rk]; if (!(sh > 0) || r == null) continue; ws += sh; s += sh * sc(r); fs.push({ t: `${lab} (${Math.round(sh * 100)}% of his ${noun})`, r, w: sh }); }
    return ws ? { v: s / ws, fs: fs.map(f => ({ ...f, w: f.w / ws })) } : { v: 0, fs: [] };
  };
  const out = {};
  for (const p of picks) {
    if (p.stat === 'BLK' || !p.pid) continue;
    const P = await prof(p.pid, p.mid); const R = P.R; if (!R || R.pace == null) continue;
    const zs = k => (P.z[k] && P.z[k].percentage || 0) / 100, ps = k => (P.pt[k] && P.pt[k].percentage || 0) / 100;
    const stTot = (P.st.catchAndShoot || 0) + (P.st.pullups || 0) + (P.st.lessThanTenFeet || 0);
    const ss = k => stTot ? (P.st[k] || 0) / stTot : 0;
    const pace = { v: -sc(R.pace), fs: [{ t: 'Pace', r: R.pace, w: 1, inv: 1 }] }; // pace rank 1 = fastest
    const parts = []; // [weight, {v, fs}]
    const pts = () => { const z = W(ZONES, R, zs), pl = W(PLAYS, R, ps), s = W(SHOTS, R, ss, 'shot points'); return [[.35, z], [.35, pl], [.15, s], [.15, pace]]; };
    const ast = () => [[.6, { v: sc(R.assistsAllowed), fs: [{ t: 'Assists allowed', r: R.assistsAllowed, w: 1 }] }], [.4, pace]];
    const reb = () => [[.6, { v: sc(R.reboundsAllowed), fs: [{ t: 'Rebounds allowed', r: R.reboundsAllowed, w: 1 }] }], [.4, pace]];
    const mix = (list) => { const res = []; for (const [w, fn] of list) for (const [w2, c] of fn()) res.push([w * w2, c]); return res; };
    if (p.stat === '3PM') {
      const threes = ZONES.slice(3); const s2 = SHOTS.slice(0, 2);
      parts.push([.35, W(threes, R, zs)], [.3, { v: sc(R.threePointersAttemptsAllowed), fs: [{ t: '3-point attempts allowed', r: R.threePointersAttemptsAllowed, w: 1 }] }], [.2, W(s2, R, ss, 'shot points')], [.15, pace]);
    } else if (p.stat === 'PTS') parts.push(...pts());
    else if (p.stat === 'AST') parts.push(...ast());
    else if (p.stat === 'REB') parts.push(...reb());
    else if (p.stat === 'RA') parts.push(...mix([[.5, ast], [.5, reb]]));
    else if (p.stat === 'PR') parts.push(...mix([[.7, pts], [.3, reb]]));
    else if (p.stat === 'PA') parts.push(...mix([[.7, pts], [.3, ast]]));
    else if (p.stat === 'PRA') parts.push(...mix([[.6, pts], [.2, reb], [.2, ast]]));
    else continue;
    const tw = parts.reduce((a, [w]) => a + w, 0);
    let s = parts.reduce((a, [w, c]) => a + w * c.v, 0) / tw;
    if (p.dir === 'U') s = -s;
    // factors: biggest contributions, merged by label
    const fm = {};
    for (const [w, c] of parts) for (const f of c.fs) { const k = f.t; const v = f.inv ? -sc(f.r) : sc(f.r); const imp = w * f.w * Math.abs(v); if (!fm[k] || fm[k].imp < imp) fm[k] = { t: f.t, r: f.r, e: v > .15 ? 1 : v < -.15 ? -1 : 0, imp }; }
    const f = Object.values(fm).sort((a, b) => b.imp - a.imp).slice(0, 3).map(x => [x.t, x.r, x.e]);
    out[p.id] = { s: Math.round(s * 100) / 100, f };
  }
  return out;
}
