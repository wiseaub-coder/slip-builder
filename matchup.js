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

// EdgeBetz usage check (on/off). Run on a propsmadness.com page.
// Input: picks = [{id, pid, mid, stat, dir}]. For each game it reads the lineup, turns every teammate listed OUT
// "off", and compares the player's per-36 in that stat (and usage) with those teammates off the floor vs his season baseline.
// Output: {id: {f: per-36 with them off, b: season per-36, u: usage change in points, m: minutes sampled, o: [names off]}}
async function edgebetzOnOff(picks) {
  const SLUG = { PTS: 'player-points', REB: 'player-rebounds', AST: 'player-assists', '3PM': 'player-made-threes', PRA: 'player-points-rebounds-assists', PR: 'player-points-rebounds', PA: 'player-points-assists', RA: 'player-rebounds-assists', BLK: 'player-blocks' };
  const J = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
  const lineups = {}, calls = {}, out = {};
  const lu = async mid => lineups[mid] || (lineups[mid] = await J(`/api/matches/${mid}/nba/lineups`));
  for (const p of picks) {
    const slug = SLUG[p.stat]; if (!slug || !p.pid || !p.mid) continue;
    const L = await lu(p.mid); if (!L || !L.home || !L.away) continue;
    const has = s => [...(s.starters || []), ...(s.bench || [])].some(x => x.player && x.player.id === p.pid);
    const side = has(L.home) ? L.home : has(L.away) ? L.away : null; if (!side) continue;
    const opp = side === L.home ? L.away : L.home;
    const outs = (side.injuries || []).filter(x => x.injury && x.injury.status === 'out' && x.player);
    if (!outs.length) continue;
    const key = `${p.mid}|${side.teamId}|${slug}`;
    if (!calls[key]) calls[key] = fetch(`/api/matches/${p.mid}/nba/lineups-statistics/${slug}?seasonReference=current`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ team: { teamId: side.teamId, players: outs.map(x => ({ playerId: x.player.id, isOn: false })) }, opponent: { teamId: opp.teamId, players: [] } }) }).then(r => r.ok ? r.json() : null).catch(() => null);
    const R = await calls[key]; if (!R || !R.team) continue;
    const me = (R.team.players || []).find(x => x.id === p.pid); if (!me || !me.filtered || !me.baseline) continue;
    const per36 = s => { const st = (s.stats || [])[0]; return st ? st.valuePer36 : null; };
    const f = per36(me.filtered), b = per36(me.baseline); if (f == null || b == null) continue;
    // name only the absent teammates who actually played real minutes this season
    const played = new Map((R.team.players || []).map(x => [x.id, x.baseline ? x.baseline.minutesPerGame * x.baseline.games : 0]));
    const o = outs.filter(x => (played.get(x.player.id) || 0) >= 150).map(x => `${(x.player.firstName || '')[0] || ''}. ${x.player.lastName}`);
    if (!o.length) continue;
    out[p.id] = { f: Math.round(f * 100) / 100, b: Math.round(b * 100) / 100, u: Math.round(((me.filtered.usagePercentage || 0) - (me.baseline.usagePercentage || 0)) * 10) / 10, m: Math.round((me.filtered.games || 0) * (me.filtered.minutesPerGame || 0)), o };
  }
  return out;
}
