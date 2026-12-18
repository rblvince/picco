<p align="center">
  <img src="docs/brand/banner.png" alt="Picco: when the chat explodes, cut the clip." width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-5.9-3446c4" alt="TypeScript 5.9">
  <img src="https://img.shields.io/badge/React-19-3446c4" alt="React 19">
  <img src="https://img.shields.io/badge/Express-5-3446c4" alt="Express 5">
  <img src="https://img.shields.io/badge/ffmpeg-9%3A16-3446c4" alt="ffmpeg 9:16">
  <img src="https://img.shields.io/badge/tests-1156-1e7a4f-1e7a4f" alt="1,156 tests">
</p>

> **Logline.** A streamer's best moments are the ones where chat explodes. Picco reads a Twitch
> VOD's chat replay, finds those peaks, and cuts them into vertical clips ready for TikTok and
> Shorts, downloading only the minutes it needs, never the whole multi-hour stream.

## On screen

![Review screen: chat activity over a 12-minute stream with three detected peaks, and the three vertical clips below them](docs/screenshots/review.png)
*Review: the chat's activity, the peaks it found (pink bands) and the 9:16 clips, each to approve, discard or re-cut.*

![New analysis form: VOD link, number of clips, vertical format](docs/screenshots/new-analysis.png)
*A new analysis: paste a VOD link, pick how many clips and the vertical format.*

<sub>Screenshots from a synthetic 12-minute test stream with a generated chat, not a real broadcast.</sub>

## Cast

| Role | Technology |
|---|---|
| Frontend | React 19, Vite 7, Tailwind CSS 4 |
| Backend | Express 5, Zod, a job queue for analyses and re-renders |
| Media | TwitchDownloaderCLI (chat), yt-dlp (sections only), ffmpeg (cut + 9:16) |
| Core | TypeScript 5.9, pure functions for parsing, signals, peaks and clips |
| Tests | Vitest, Supertest, 80% coverage thresholds |

```
Twitch VOD ─► chat (TwitchDownloaderCLI) ─► peak detection ─► clip sections (yt-dlp) ─► 9:16 render (ffmpeg) ─► clip-01.mp4 …
```

## Behind the scenes

- **Chatters, not messages.** Activity counts distinct chatters plus distinct users sending hype
  (KEKW, LUL, POG, laughter, "clip it"), so one spammer cannot fake a peak.
- **A peak is relative to its own stream.** The baseline is a rolling 5-minute median, and a 5 s
  bucket is hot at 2.5× that baseline: a constantly busy chat produces no false peaks.
- **Chat reacts late.** Clips start 20 s before the burst and end 10 s after, 30–60 s long,
  never overlapping, ranked by score.
- **Download sections, not streams.** `yt-dlp --download-sections` fetches only the clip ranges.
- **Every edit starts from the original.** The 16:9 cut is kept as `clip-NN.source.mp4`, so a new
  layout, a tighter trim or a facecam region re-renders without quality loss.
- **Local by design.** The web server listens on `127.0.0.1` only and refuses foreign `Host`
  headers.

### Vertical layouts (`--layout`)

| Layout | Result |
|---|---|
| `blur` (default) | full 16:9 frame centered over a blurred, zoomed copy of itself |
| `crop` | centered 9:16 crop, best when the action is in the middle |
| `facecam` | `--facecam x,y,w,h` region (fractions of the frame) on top, centered gameplay below |
| `none` | keep the horizontal clip |

If the camera sits in the top-right corner taking a quarter of the width and a third of the
height, use `--facecam 0.75,0,0.25,0.33`.

## Shoot it yourself

Requirements: Node.js ≥ 20, `ffmpeg` and `yt-dlp` (`brew install ffmpeg yt-dlp`, keep yt-dlp
updated), and [TwitchDownloaderCLI](https://github.com/lay295/TwitchDownloader/releases) on your
`PATH`, in `./bin/TwitchDownloaderCLI`, or at `PICCO_TWITCH_DOWNLOADER`.
Picco prefers `./bin/yt-dlp` when present (the standalone macOS build from the yt-dlp releases,
which does not need the system Python). Subscriber-only VODs need a logged-in Twitch session:
set `PICCO_YTDLP_COOKIES_BROWSER=chrome` (or `firefox`, `safari`, …) in `.env`. The browser (and
the macOS Keychain) is read once; only the Twitch cookies are kept in `output/.twitch/cookies.txt`
(owner-only) and refreshed from the browser when Twitch rejects them.

```bash
npm install

# Command line
npm run picco -- https://www.twitch.tv/videos/2001234567          # download chat + clips
npm run picco -- 2001234567 --top 3 --analyze-only                # only find the peaks
npm run picco -- --chat chat.json --video vod.mp4                 # fully local, cut with ffmpeg
npm run picco -- 2001234567 --facecam 0.7,0.05,0.25,0.3           # facecam on top, gameplay below

# Web app
npm run app   # builds the UI and serves everything on http://localhost:5174
```

Output goes to `output/<vod-id>/`: `clip-01.mp4` (vertical 1080×1920, best first) …, the
original cut `clip-01.source.mp4`, `analysis.json` (activity per 5 s bucket, peaks and clips)
and `review.json` (approvals and edits from the web app).

Environment: `PICCO_PORT` (default 5174), `PICCO_OUTPUT` (default `output`), plus the binary
override above.

## Dailies

```bash
npm test            # 1,156 tests in 100 files (Vitest); 7 need ffmpeg in bin/
npm run coverage    # fails under 80%
npm run typecheck   # server + web
npm run dev:server  # API with reload on :5174
npm run dev:web     # Vite on :5173, proxies /api
```

The tests cover the chat parser, the signals and peak detection, clip selection, the ffmpeg
filter graphs (with a real ffmpeg integration test), the CLI pipeline, the HTTP API and job queue,
and the web app's helpers.

## Credits

Written and directed by **Vincent** ([@rblvince](https://github.com/rblvince)), built with
Claude Code as an AI pair programmer.

Released under the [MIT License](LICENSE).

<p align="center"><img src="docs/brand/logo.png" alt="rblvince clapperboard mark" width="32"></p>
