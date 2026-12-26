// EdgeBetz v2 scorer (official since Dec 26). Sharp-anchored, projection-based.
// Runs in a propsmadness.com page. The app uses its p for edges, tiers and sorting.
// Usage: await edgebetzV2(picks, {spreads, mu, oo})  -> {id: {p, s, mu, sd, mn, sh, ap}}
async function edgebetzV2(picks, opt) {
  opt = opt || {};
  const C = window.__v2c || (window.__v2c = { ms: {}, offers: {}, lu: {}, matches: null });
  const SLUG = { PTS: 'player-points', REB: 'player-rebounds', AST: 'player-assists', '3PM': 'player-made-threes', PRA: 'player-points-rebounds-assists', PR: 'player-points-rebounds', PA: 'player-points-assists', RA: 'player-rebounds-assists', BLK: 'player-blocks' };
  const KEY = { PTS: 'points', REB: 'rebounds', AST: 'assists', '3PM': 'threePointersMade', PRA: 'pointsReboundsAndAssists', PR: 'pointsAndRebounds', PA: 'pointsAndAssists', RA: 'reboundsAndAssists', BLK: 'blocks' };
  const VK = { PTS: 1.9, PR: 1.8, PA: 1.8, PRA: 1.7, RA: 1.3, REB: 1.2, AST: 1.2, '3PM': 1.1, BLK: 1.1 };
  const AB = { GS: 'GSW', NY: 'NYK', SA: 'SAS', NO: 'NOP', UTAH: 'UTA', WSH: 'WAS', PHO: 'PHX', BRK: 'BKN' };
  const ab = a => AB[a] || a;
  const norm = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/[^a-z]/g, '');
  const j = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
  const imp = a => a == null ? null : (a < 0 ? -a / (-a + 100) : 100 / (a + 100));
  const cl = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const CAL = opt.cal || 0.75; // shrink of model-only chances toward 50%
  if (!C.matches) {
    const m = await j('/api/offer/nba/matches');
    const arr = Array.isArray(m) ? m : Object.values(m || {}).find(Array.isArray) || [];
    C.matches = {};
    for (const g of arr) { const x = g.match || g; C.matches[ab(x.awayTeam.nameAbbreviation) + '@' + ab(x.homeTeam.nameAbbreviation)] = x; }
  }
  async function lineup(mid) {
    if (!C.lu[mid]) C.lu[mid] = await j(`/api/matches/${mid}/nba/lineups`);
    return C.lu[mid];
  }
  async function games(pid) {
    if (!C.ms[pid]) {
      const r = await j(`/api/players/${pid}/match-statistics?seasonReference=current`);
      const rows = (r && (r.matchPlayerStatistics || r)) || [];
      C.ms[pid] = (Array.isArray(rows) ? rows : []).filter(x => x.statistics && x.statistics.minutesPlayed > 0)
        .sort((a, b) => b.match.startDateTimestamp - a.match.startDateTimestamp);
    }
    return C.ms[pid];
  }
  // negative binomial / Poisson P(X > line)
  function pOver(mu, v, line) {
    if (!(mu > 0)) return 0.01;
    const k0 = Math.floor(line);
    let cdf = 0;
    if (v <= mu * 1.01) { let p = Math.exp(-mu); for (let k = 0; k <= k0; k++) { cdf += p; p = p * mu / (k + 1); } }
    else { const r = mu * mu / (v - mu), q = r / (r + mu); let p = Math.exp(r * Math.log(q)); for (let k = 0; k <= k0; k++) { cdf += p; p = p * (k + r) / (k + 1) * (1 - q); } }
    return cl(1 - cdf, 0.01, 0.99);
  }
  const out = {};
  for (const pk of picks) {
    try {
      const g = C.matches[pk.game]; if (!g) continue;
      const mid = g.id, lu = await lineup(mid); if (!lu) continue;
      const home = ab(g.homeTeam.nameAbbreviation) === pk.team, side = home ? lu.home : lu.away;
      const all = [...(side.starters || []), ...(side.bench || [])];
      const me = all.find(x => norm(x.player.firstName + x.player.lastName) === norm(pk.player));
      if (!me) continue;
      const pid = me.player.id, G = await games(pid); if (G.length < 3) continue;
      const key = KEY[pk.stat], st = x => x.statistics[key] || 0, mn = x => x.statistics.minutesPlayed;
      const L10 = G.slice(0, 10), sumM = a => a.reduce((s, x) => s + mn(x), 0), sumS = a => a.reduce((s, x) => s + st(x), 0);
      const rs = sumS(G) / Math.max(1, sumM(G)), m10 = sumM(L10), r10 = sumS(L10) / Math.max(1, m10);
      let r = (m10 * r10 + 300 * rs) / (m10 + 300); // recent form pulled toward the season rate
      // late news: usage with tonight's outs off the floor
      const oo = opt.oo && opt.oo[pk.id];
      if (oo && oo.b > 0 && oo.m >= 60) r *= 1 + cl((oo.f / oo.b - 1) * oo.m / (oo.m + 300), -0.2, 0.2);
      const l10min = m10 / L10.length, em = me.expectedMinutes || l10min;
      let m = 0.6 * em + 0.4 * l10min;
      const sp = opt.spreads && opt.spreads[pk.game];
      if (sp >= 10 && l10min >= 28) m *= 0.95; // starters sit late in likely blowouts
      const mu0 = opt.mu && opt.mu[pk.id];
      const sOver = mu0 ? (pk.dir === 'O' ? mu0.s : -mu0.s) : 0;
      const mean = r * m * (1 + 0.04 * cl(sOver, -1, 1));
      const xs = G.slice(0, 20).filter(x => mn(x) >= 10).map(x => st(x) * m / mn(x));
      const avg = xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
      const ve = xs.length > 4 ? xs.reduce((a, b) => a + (b - avg) ** 2, 0) / (xs.length - 1) : VK[pk.stat] * mean;
      const v = 0.5 * ve + 0.5 * VK[pk.stat] * mean;
      const side1 = ln => pk.dir === 'O' ? pOver(mean, v, ln) : 1 - pOver(mean, v, ln);
      const model = side1(pk.line);
      // sharp book anchor
      if (!C.offers[pid]) C.offers[pid] = (await j(`/api/players/${pid}/match/${mid}/bet-offers`)) || {};
      const offs = (C.offers[pid].offer || []).map(x => x.bet).filter(b => b && b.market && b.market.slug === SLUG[pk.stat]);
      // data check: the sportsbook's own line for this same stat should be close to Underdog's
      let bad = null;
      const fdAny = offs.find(x => x.sportsbook && ['FanDuel', 'DraftKings'].includes(x.sportsbook.name) && x.line != null && x.odds && x.odds.over != null && x.odds.under != null); // main lines only (alternate lines have one side)
      if (fdAny && Math.abs(fdAny.line - pk.line) >= Math.max(3, 0.3 * pk.line)) bad = 'Underdog line ' + pk.line + ' vs ' + fdAny.sportsbook.name + ' ' + fdAny.line + ' for this stat';
      let sh = null, q, src;
      for (const bk of ['FanDuel', 'DraftKings', 'Caesars']) {
        const b = offs.find(x => x.sportsbook && x.sportsbook.name === bk && x.odds && x.odds.over != null && x.odds.under != null);
        if (b && Math.abs(b.line - pk.line) <= 2) {
          const io = imp(b.odds.over), iu = imp(b.odds.under), fo = io / (io + iu);
          const fs = pk.dir === 'O' ? fo : 1 - fo;
          sh = { b: bk === 'FanDuel' ? 'FD' : bk === 'DraftKings' ? 'DK' : 'CZR', l: b.line, p: +cl(fs + side1(pk.line) - side1(b.line), 0.02, 0.98).toFixed(3) };
          break;
        }
      }
      if (sh) { q = sh.p + cl(0.3 * (model - sh.p), -0.04, 0.04); src = 'S'; }
      else { q = 0.5 + CAL * (model - 0.5); src = 'M'; }
      q = cl(q, 0.02, 0.98);
      // other pick'em apps
      const ap = {};
      for (const [nm, code] of [['PrizePicks', 'PP'], ['Sleeper', 'SL'], ['Underdog Fantasy', 'UD']]) {
        const b = offs.find(x => x.sportsbook && x.sportsbook.name === nm);
        if (!b) continue;
        const odd = pk.dir === 'O' ? b.odds && b.odds.over : b.odds && b.odds.under;
        const be = imp(odd);
        ap[code] = { l: b.line, q: +cl(q + side1(b.line) - side1(pk.line), 0.02, 0.98).toFixed(3) };
        if (be) ap[code].be = +be.toFixed(3);
      }
      // reliability badge: how solid is this number (side-independent)
      const rr = []; let sc = 0;
      if (sh) {
        sc += 2; rr.push('+' + (sh.b === 'FD' ? 'FanDuel' : sh.b === 'DK' ? 'DraftKings' : 'Caesars') + ' prices this prop');
        if (sh.l === pk.line) { sc += 1; rr.push('+Same line as Underdog'); } else { sc -= 1; rr.push('-Sharp line is ' + sh.l + ', so we adjusted'); }
        const gap = Math.abs(model - sh.p);
        if (gap <= 0.06) { sc += 1; rr.push('+Our projection agrees with the market'); } else if (gap > 0.12) { sc -= 1; rr.push('-Our projection and the market disagree'); }
      } else { sc -= 1; rr.push('-No sharp line, projection only'); }
      if (opt.early) { sc -= 1; rr.push('-Early lines, lineups not set'); }
      else if (side.status === 'confirmed') { sc += 1; rr.push('+Lineup confirmed'); }
      else { sc -= 1; rr.push('-Lineup not confirmed yet'); }
      const mins = L10.map(mn), msd = Math.sqrt(mins.reduce((s, x) => s + (x - l10min) ** 2, 0) / Math.max(1, mins.length - 1));
      if (G.length < 8) { sc -= 1; rr.push('-Only ' + G.length + ' games played'); }
      else if (Math.abs(em - l10min) <= 3 && msd <= 5) { sc += 1; rr.push('+Steady minutes lately'); }
      else if (Math.abs(em - l10min) > 5 || msd > 7) { sc -= 1; rr.push('-Minutes have been swinging'); }
      const rl = sc >= 4 ? 'S' : sc >= 1 ? 'F' : 'K';
      // the other side (needs Underdog's other multiplier, pk.mo)
      let po = null;
      if (pk.mo > 1) {
        const mOther = 1 - model, shO = sh ? 1 - sh.p : null;
        po = shO != null ? shO + cl(0.3 * (mOther - shO), -0.04, 0.04) : 0.5 + CAL * (mOther - 0.5);
        po = +cl(po, 0.02, 0.98).toFixed(3);
      }
      out[pk.id] = { p: +q.toFixed(3), s: src, l: pk.line, mu: +mean.toFixed(2), sd: +Math.sqrt(v).toFixed(2), mn: Math.round(m) };
      if (po != null) out[pk.id].po = po;
      out[pk.id].rl = rl; out[pk.id].rr = rr;
      if (bad) out[pk.id].bad = bad;
      if (sh) out[pk.id].sh = sh;
      if (Object.keys(ap).length) out[pk.id].ap = ap;
    } catch (e) { /* skip this pick */ }
  }
  return out;
}
