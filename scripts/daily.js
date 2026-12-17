// Daily data for Lock-In Coach. Runs every morning in GitHub Actions (.github/workflows/daily.yml).
// Reads every finished NBA game's box score from ESPN, scores it with YOUR Sleeper league's scoring,
// and writes data/daily.json with:
//   teams    — fantasy points each defense gives up to guards / forwards / centers, vs league average, + pace
//   players  — every player's averages, last 5, last 14 days, minutes trend and last 15 games (free agents too)
//   schedule — the next 14 days of games
//   trending — Sleeper's most added / dropped players in the last 24 hours
// The raw box scores live in data/boxes.json, kept between runs by the Actions cache (not committed).
const fs = require('fs'), path = require('path');
const C = require('../core.js');
const ROOT = path.join(__dirname, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const SLEEPER = 'https://api.sleeper.app/v1', SITE = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
const BOX = path.join(ROOT, 'data', 'boxes.json'), OUT = path.join(ROOT, 'data', 'daily.json');
const TEAMS = new Set('ATL BOS BKN CHA CHI CLE DAL DEN DET GS HOU IND LAC LAL MEM MIA MIL MIN NO NY OKC ORL PHI PHX POR SAC SA TOR UTAH WSH'.split(' '));
const K = ['MIN', 'PTS', 'REB', 'AST', 'STL', 'BLK', 'TO', 'TPM', 'TPA', 'FGM', 'FGA', 'FTM', 'FTA', 'OREB', 'DREB', 'PF'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const r1 = x => Math.round(x * 10) / 10, r3 = x => Math.round(x * 1000) / 1000;

async function get(url, tries = 3) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (lockin-daily)' } });
      if (!r.ok) throw new Error(r.status + ' ' + url);
      return await r.json();
    } catch (e) { if (i >= tries - 1) throw e; await sleep(1500 * (i + 1)); }
  }
}
async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]).catch(e => { console.log('skip:', e.message); return null; }); }
  }));
  return out;
}
const dayList = (a, b) => { const out = []; for (let d = a; d <= b; d = C.addDays(d, 1)) out.push(d); return out; };

async function games(day) {
  const j = await get(`${SITE}/scoreboard?dates=${day}&limit=50`);
  return (j.events || []).map(e => {
    const c = (e.competitions || [])[0] || {}, st = ((e.status || c.status || {}).type) || {};
    const tm = c.competitors || [], h = tm.find(x => x.homeAway === 'home') || {}, a = tm.find(x => x.homeAway === 'away') || {};
    return { id: String(e.id), date: C.etDate(new Date(e.date)), start: new Date(e.date).getTime(), state: st.state || 'pre',
      type: e.season && e.season.type, home: h.team && h.team.abbreviation, away: a.team && a.team.abbreviation };
  }).filter(g => TEAMS.has(g.home) && TEAMS.has(g.away) && (!g.type || g.type === 2));
}

async function summary(g, names) {
  const j = await get(`${SITE}/summary?event=${g.id}`);
  const p = {};
  for (const tb of ((j.boxscore || {}).players || [])) {
    const side = (tb.team && tb.team.abbreviation) === g.home ? 1 : 0;
    for (const s of (tb.statistics || [])) {
      const labels = s.labels || s.names || [];
      for (const a of (s.athletes || [])) {
        const id = a.athlete && String(a.athlete.id);
        if (!id || a.didNotPlay || !(a.stats || []).length) continue;
        const b = C.boxFrom(labels, a.stats);
        p[id] = [side, ...K.map(k => b[k] || 0)];
        names[id] = [a.athlete.displayName || a.athlete.shortName || '', (a.athlete.position && a.athlete.position.abbreviation) || (names[id] || [])[1] || ''];
      }
    }
  }
  return Object.keys(p).length ? p : null;
}

(async () => {
  const today = C.etDate(new Date()), yest = C.addDays(today, -1), season = C.nbaSeasonYear();
  let store = fs.existsSync(BOX) ? JSON.parse(fs.readFileSync(BOX, 'utf8')) : null;
  if (!store || store.season !== season) store = { season, through: null, games: {}, names: {} };

  // 1) box scores for every finished regular-season game we don't have yet
  const from = store.through ? C.addDays(store.through, -2) : `${season - 1}1015`;
  const days = from <= yest ? dayList(from, yest) : [];
  const boards = (await pool(days, 4, games)).filter(Boolean).flat();
  const need = boards.filter(g => g.state === 'post' && !store.games[g.id]);
  console.log(`scanned ${days.length} days, ${need.length} new games`);
  await pool(need, 4, async g => {
    const p = await summary(g, store.names);
    if (p) store.games[g.id] = { d: g.date, h: g.home, a: g.away, p };
  });
  if (days.length) store.through = yest;
  fs.mkdirSync(path.dirname(BOX), { recursive: true });
  fs.writeFileSync(BOX, JSON.stringify(store));

  // 2) league scoring
  let scoring = C.FALLBACK_SCORING;
  try { scoring = C.usedScoring((await get(`${SLEEPER}/league/${cfg.leagueId}`)).scoring_settings || {}) || scoring; } catch (e) { console.log('scoring fallback:', e.message); }

  // 3) walk every game: defense allowed by position group, pace, player logs
  const G = ['G', 'F', 'C'], list = Object.entries(store.games).sort((a, b) => a[1].d.localeCompare(b[1].d));
  const T = {}; for (const t of TEAMS) T[t] = { gp: 0, all: [], G: [], F: [], C: [], pos: [] };
  const P = {};
  for (const [gid, g] of list) {
    const per = { 1: { all: 0, G: 0, F: 0, C: 0, poss: 0 }, 0: { all: 0, G: 0, F: 0, C: 0, poss: 0 } };
    for (const id in g.p) {
      const [side, ...v] = g.p[id], b = {}; K.forEach((k, i) => b[k] = v[i]);
      const fp = C.fpts(b, scoring, cfg.ddStack), grp = C.posGroup((store.names[id] || [])[1]);
      const team = side ? g.h : g.a, opp = side ? g.a : g.h, x = per[side];
      x.all += fp; if (grp) x[grp] += fp; x.poss += b.FGA - b.OREB + b.TO + 0.44 * b.FTA;
      (P[id] = P[id] || []).push([g.d, opp, side, r1(fp), b.MIN, team]);
    }
    // what each DEFENSE gave up = the other side's production
    for (const [def, side] of [[g.h, 0], [g.a, 1]]) {
      const t = T[def]; if (!t) continue;
      t.gp++; t.all.push(per[side].all); G.forEach(k => t[k].push(per[side][k]));
      t.pos.push((per[0].poss + per[1].poss) / 2);
    }
  }
  const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const lg = {}; for (const k of ['all', ...G]) lg[k] = avg(Object.values(T).flatMap(t => t[k]));
  const teams = {};
  for (const ab in T) {
    const t = T[ab], fac = {}, alw = {};
    for (const k of ['all', ...G]) {
      if (!t.gp || !lg[k]) { fac[k] = 1; alw[k] = 0; continue; }
      const blend = 0.65 * avg(t[k]) + 0.35 * avg(t[k].slice(-10));      // season + recent form
      const shrunk = (blend * t.gp + lg[k] * 8) / (t.gp + 8);              // small samples pulled toward average
      fac[k] = r3(shrunk / lg[k]); alw[k] = r1(avg(t[k]));
    }
    teams[ab] = { gp: t.gp, allowed: alw, last10: r1(avg(t.all.slice(-10))), factor: fac, pace: r1(avg(t.pos)) };
  }
  for (const k of ['all', ...G]) Object.keys(teams).sort((a, b) => teams[b].factor[k] - teams[a].factor[k]).forEach((ab, i) => {
    (teams[ab].rank = teams[ab].rank || {})[k] = i + 1;   // 1 = gives up the most (easiest matchup)
  });
  Object.keys(teams).sort((a, b) => teams[b].pace - teams[a].pace).forEach((ab, i) => teams[ab].paceRank = i + 1);

  const players = {}, d14 = C.addDays(today, -14);
  for (const id of Object.keys(P).sort()) {
    const gl = P[id], fp = gl.map(x => x[3]), last5 = fp.slice(-5), r14 = gl.filter(x => x[0] >= d14);
    players[id] = { n: (store.names[id] || [])[0] || '', p: (store.names[id] || [])[1] || '', t: gl[gl.length - 1][5],
      gp: gl.length, avg: r1(avg(fp)), l5: r1(avg(last5)), l14: r1(avg(r14.map(x => x[3]))), l14n: r14.length,
      hi: Math.max(...fp), min: r1(avg(gl.map(x => x[4]))), min5: r1(avg(gl.slice(-5).map(x => x[4]))),
      lastDate: gl[gl.length - 1][0], last: gl.slice(-15).map(x => [x[0], x[1], x[2], x[3]]) };
  }

  // 3b) full season logs (box stats) for every player on a roster in the league — the app's lock-in math uses these
  const logs = {};
  try {
    const [rosters, sp] = await Promise.all([get(`${SLEEPER}/league/${cfg.leagueId}/rosters`), get(`${SLEEPER}/players/nba`)]);
    const byName = {}; for (const id in store.names) byName[C.nmKey(store.names[id][0])] = id;
    const want = new Set();
    for (const r of rosters) for (const sid of [].concat(r.players || [], r.reserve || [], r.taxi || [])) {
      const q = sp[sid]; if (!q) continue;
      const eid = (q.espn_id && P[String(q.espn_id)]) ? String(q.espn_id) : byName[C.nmKey(q.full_name)];
      if (eid) want.add(eid);
    }
    for (const [gid, g] of list) for (const id in g.p) if (want.has(id)) {
      const [side, ...v] = g.p[id];
      (logs[id] = logs[id] || []).push([g.d, side ? g.a : g.h, side, ...v]);
    }
    console.log(`logs for ${Object.keys(logs).length} rostered players`);
  } catch (e) { console.log('logs failed:', e.message); }

  // 4) next 14 days of games
  const ahead = (await pool(dayList(today, C.addDays(today, 13)), 4, games)).filter(Boolean).flat();
  const schedule = {};
  for (const g of ahead) (schedule[g.date] = schedule[g.date] || []).push([g.away, g.home, g.start]);

  // 5) Sleeper trending
  let trending = { add: [], drop: [] };
  try {
    const t = async k => (await get(`${SLEEPER}/players/nba/trending/${k}?lookback_hours=24&limit=50`)).map(x => [String(x.player_id), x.count]);
    trending = { add: await t('add'), drop: await t('drop') };
  } catch (e) { console.log('trending failed:', e.message); }

  const out = { updated: new Date().toISOString(), day: today, season, through: store.through, games: list.length,
    scoring, league: Object.fromEntries(Object.entries(lg).map(([k, v]) => [k, r1(v)])), teams, players, logs, schedule, trending };
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log(`wrote daily.json: ${list.length} games, ${Object.keys(players).length} players, ${Object.keys(schedule).length} schedule days`);
})().catch(e => { console.error(e); process.exit(1); });
