# 🏀 HoopsTracker

A lightweight, no-install web app for tracking high-school basketball stats while you watch
game video from the **NFHS Network**, with one-click export to **MaxPreps**.

- **Roster management**: teams (Varsity/JV/etc. by season), players with jersey #, grade, position and height.
  Import or export the roster as CSV. Duplicate jersey numbers are flagged.
- **Video tracking**: three ways to watch the game while you tag stats:
  1. **NFHS window**: opens the NFHS Network stream in a popup beside the tracker.
  2. **Capture NFHS tab**: shows the NFHS tab inside the tracker using screen capture. You can also
     record it to a `.webm` file so every tagged play has a video timestamp.
  3. **Video file**: load a downloaded or recorded game video. Each stat is stamped with the video
     time, and you can click any play in the play-by-play to jump back to it.
- **Fast stat entry**: click buttons or use the keyboard. Type a jersey number to select a player, then
  press a stat key.
- **Game clock and minutes**: run the game clock and the five players on the court get credit for minutes.
- **Box score**: line score by quarter, full player stat lines, team rebounds and turnovers, totals, CSV and print.
- **Season stats**: totals and per-game averages, games played and win/loss record.
- **MaxPreps export**: builds a MaxPreps stat-import `.txt` file for each game.
- **Backup and restore**: all data lives in your browser (localStorage). Download a JSON backup to keep it
  safe or to move it to another computer.

## Stats tracked

Everything MaxPreps tracks for basketball players:

| Stat | Notes |
| --- | --- |
| MIN | From the tracker's game clock for on-court players. You can edit it in the box score |
| PTS | Worked out from FGs and FTs |
| FGM / FGA / FG% | 2s and 3s together |
| 2PM / 2PA | Worked out |
| 3PM / 3PA / 3P% | |
| FTM / FTA / FT% | |
| OREB / DREB / REB | Team rebounds can go to "Team" |
| AST, STL, BLK, TO | Team turnovers can go to "Team" |
| PF, TF (technicals) | Team fouls per period are shown on the scoreboard |
| CHG (charges taken), DEFL (deflections) | |

You can also record opponent scoring by period (`Shift+1/2/3`), which gives you the final score and line score.

## Running it

It's plain HTML, CSS and JavaScript modules, with no build step and no dependencies.

```bash
npm start          # http://localhost:8080
npm test           # unit tests for stat math, MaxPreps export and CSV parsing
```

You can also host the folder on any static host, such as GitHub Pages or Netlify.
Browsers block JS modules on `file://`, so serve the folder rather than opening `index.html` directly.

## Workflow

1. **Roster**: create the team, then add players or import a CSV (`#, First, Last, Grade, Pos, Height`).
   Keep jersey numbers the same as your MaxPreps roster, because MaxPreps matches imported stats by jersey number.
2. **Settings**: enter your MaxPreps **Stat Supplier ID** (see below).
3. **Games → Add game**: opponent, date, home/away and the NFHS Network event link.
4. **Track**: pick a video mode and sub your starters in with ↑. Start the clock (`C`) and tag plays.
5. **Box score / Export**: check the numbers and uncheck anyone who didn't play. Then click
   **Download MaxPreps file** and upload it in MaxPreps' stat import for that game.

### Keyboard shortcuts (tracker)

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| jersey # | select player | `M` | select Team |
| `Q` / `A` | 2PT make / miss | `R` / `F` | off / def rebound |
| `W` / `S` | 3PT make / miss | `T` | assist |
| `E` / `D` | FT make / miss | `G` | steal |
| `Y` | block | `H` | turnover |
| `U` | personal foul | `J` | technical foul |
| `I` | charge taken | `K` | deflection |
| `Shift+1/2/3` | opponent scores | `O` | sub selected player in/out |
| `C` | start/stop clock | `Z` | undo last |
| `Space` | play/pause (video file) | `←/→` | ±5s (`Shift` ±1s) |

## MaxPreps export format

MaxPreps' [stat import spec](https://www.maxpreps.com/utility/stat_import/field_specs.aspx) asks for:

- a `.txt` file with every field pipe (`|`) delimited, and no quotes or parentheses in the filename
- **line 1**: your 32-character Stat Supplier ID
- **line 2**: the field names, starting with the jersey number
- **one line per athlete** after that

Only declared fields are updated, so you can turn a stat off in Settings and MaxPreps will leave that
column alone. Minutes are left out automatically if you didn't run the clock.

> ⚠️ **Check the field names once.** The MaxPreps spec page couldn't be reached while this was built.
> The default names (`Points`, `FieldGoalsMade`, `ThreePointAttempts`, …) are a best guess, and every one
> can be edited under **Settings → Export fields**. Open the spec page while signed in to MaxPreps,
> compare the basketball names, and fix any that differ before your first import.
> If you don't have a Stat Supplier ID, ask MaxPreps support how to get one for your program.

## Notes on NFHS Network

NFHS Network streams are subscription-only and can't be embedded in other sites. That's why the app
opens the stream in a separate window, or captures that window with the browser's built-in screen capture.
Screen capture and recording work in desktop Chrome, Edge and Firefox. Only record games you're allowed to.
Recordings stay on your computer.

## Project layout

```
index.html           app shell
css/styles.css       styles (light and dark)
js/app.js            router and team switcher
js/store.js          localStorage-backed state, backup and restore
js/stats.js          stat definitions, box score and season math (pure, tested)
js/maxpreps.js       MaxPreps import-file builder (pure, tested)
js/csv.js            CSV read/write and roster import (pure, tested)
js/views/*.js        roster, games, tracker, box score, season, settings
server.js            zero-dependency static server for `npm start`
test/                node:test unit tests
```
