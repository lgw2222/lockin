# Lock-In Coach (repo: lgw2222/lockin)

Tells Garrott when to lock in each starter in the Sleeper league **The New Dynasty League**
(league 1416329086271320064, user lgw2), with stats, charts and alerts.
Site: https://lgw2222.github.io/lockin/

## Files
- `index.html` — the app (Lock-ins, Roster, Alerts, Settings tabs; player detail with charts)
- `core.js` — shared logic: loads Sleeper + ESPN data, scores games, decides lock/pass, builds alerts
- `scripts/alerts.js` + `.github/workflows/alerts.yml` — Discord alerts while the app is closed
- `scripts/daily.js` + `.github/workflows/daily.yml` — every morning (4:17 AM Central) rebuilds `data/daily.json`:
  defense vs G/F/C in the league's scoring, pace, every NBA player's averages/last 14 days/last 15 games,
  next 14 days of schedule, Sleeper trending. Raw box scores are kept in the Actions cache (`data/boxes.json`, gitignored).
- `config.json` — league/user/risk/time zone for the Discord bot (no secrets)
- `sw.js`, `lockin.webmanifest`, `icon-*.png` — phone notifications + install as an app

## How the call is made
Sleeper rule: lock a game only before the player's next game tips; if never locked, the LAST game
of the week counts, even a DNP (0). For each finished game the app computes the **pass value** —
what he's expected to end the week with if you pass and keep choosing smartly (backward induction
over his remaining games, using this season's games, weighted toward the last 5, padded with last
season early on, and a play chance from his injury status). Lock if this game ≥ pass value
(× 0.9 "Play it safe", × 1.1 "Swing big").

v1.1 matchups: each remaining game gets a multiplier = opponent's fantasy points allowed to his position
group vs league average (season blended with last 10, shrunk toward average, clipped 0.82–1.2)
× his own history vs that team (2+ games, ±8% max) × 0.97 on the second night of a back-to-back.
The pass value uses those multipliers, so a soft schedule ahead means "wait", a tough one means "lock".

## Moves tab (v1.1)
Free agents in the league ranked by value per game (55% last 14 days + 45% season), plus this-week lock-in
value, games left / next week, minutes trend, Sleeper trending adds. Add/drop pairs suggested when an FA beats
one of your bottom 5 by 2+ pts/game (12%+); players 23 and under and injured guys are flagged, never auto-dropped
(dynasty). Trending adds/drops show who owns them in the league. Daily "Pickup idea" alert when the gain is 3+.
Sleeper has no public write API, so moves are made in Sleeper.

## Daily data (needed for matchups + Moves)
After uploading: Actions tab → "Daily data" → Run workflow once (first run takes ~5 min). Then it runs itself every morning.

## Discord alerts (optional, one-time)
1. In Discord: Server Settings → Integrations → Webhooks → New Webhook → pick a channel → Copy Webhook URL.
2. Add it as a secret: github.com/lgw2222/lockin/settings/secrets/actions/new — name `DISCORD_WEBHOOK`.
3. Actions tab → "Lock-in alerts" → Run workflow once. The first run only learns what already
   happened (no spam); later runs post.
Never put the webhook in a file — the fantasy football one got spammed that way.

Alerts: lock/pass call when a starter's game ends, 60-min deadline reminder for "lock" calls,
"on fire" mid-game (85th+ percentile), Out/Doubtful warnings.

## Known unknowns (check on first real use)
- Sleeper's NBA scoring key names are mapped by best guess; Settings → Scoring check compares my
  score with Sleeper's for players with one finished game. If it mismatches, flip the
  double-double toggle; if still off, the key names in core.js `STAT_OF` need adjusting.
- "Looks locked" detection assumes Sleeper's matchup players_points stays on the locked game.
- Manual "I locked it" marks live in this phone's browser only; the Discord bot can't see them.

## Version
v1.0 — 2026-10-30 (Claude)
v1.1 — 2026-12-17 (Claude): matchups/defense model, daily data job, Moves tab (free agents, trending, add/drop), defense table, lineup swap idea
v1.2 — 2026-12-17 (Claude): fixed ESPN id matching (Sleeper NBA has no espn_id; the old ESPN fantasy lookup failed, causing 0 pts / NaN / "not enough games"); now matches by name via daily file, ESPN team rosters, then box scores. Season logs come from daily.json "logs" (all league-rostered players). Cards show season avg, last 5, this week's scores and a lock target ("lock if X+") for each game left. Moves shows trending before daily data exists.
v1.2.1 — 2026-12-17 (Claude): core.js?v= cache-bust (phone was running a cached old core.js), dropped the /teams lookup (blocked by CORS). Verified on real data in his PC browser: ids, season logs, this-week fantasy points and lock targets all load; Sleeper scoring check 2/3 exact (Ja Morant 22 vs 20).
v1.3 — 2026-12-17 (Claude): "Open Sleeper" button on every card and player sheet (Android intent into com.sleeperbot at sleeper.com/leagues/ID/matchup, web fallback; Sleeper claims all sleeper.com URLs in assetlinks). Moves links open the app too. Lock targets also shown in the player sheet.
v1.3.1 — 2026-12-17 (Claude): Open Sleeper is now a plain https sleeper.com link (the com.sleeperbot intent sent him to the Play Store: the app does not handle that path via intent). Opens the app if Android "Open supported links" is on for Sleeper, else the website.
