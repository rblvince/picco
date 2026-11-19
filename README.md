# Picco

Finds the moments of a Twitch VOD where chat explodes and cuts them into clips.

```
Twitch VOD ─► chat (TwitchDownloaderCLI) ─► peak detection ─► clip sections (yt-dlp) ─► 9:16 render (ffmpeg) ─► clip-01.mp4 …
```

Only the clip ranges are downloaded (`yt-dlp --download-sections`), never the full multi-hour VOD.

## Requirements

- Node.js ≥ 20
- `ffmpeg`, `yt-dlp` (`brew install ffmpeg yt-dlp`; keep yt-dlp updated: `brew upgrade yt-dlp`)
- [TwitchDownloaderCLI](https://github.com/lay295/TwitchDownloader/releases) for the chat replay:
  put it on your `PATH`, in `./bin/TwitchDownloaderCLI`, or point `PICCO_TWITCH_DOWNLOADER` at it.

## Usage

```bash
npm install
npm run picco -- https://www.twitch.tv/videos/2001234567          # download chat + clips
npm run picco -- 2001234567 --top 3 --analyze-only                # only find the peaks
npm run picco -- --chat chat.json --video vod.mp4                 # fully local, cut with ffmpeg
npm run picco -- 2001234567 --facecam 0.7,0.05,0.25,0.3           # facecam on top, gameplay below
```

Output goes to `output/<vod-id>/`: `clip-01.mp4` (vertical 1080×1920, best first) …,
`clip-01.source.mp4` (the original 16:9 cut, kept for re-rendering) and `analysis.json`
(activity per 5 s bucket, peaks and clips — the data the web dashboard will chart).

## How peaks are detected

1. Chat is split into 5 s buckets: messages, distinct chatters, distinct users sending hype
   (KEKW, LUL, POG, laughter, "clip it"…).
2. Activity = distinct chatters + distinct hype senders, so a single spammer cannot fake a peak.
3. Baseline = rolling median over 5 min; a bucket is hot when activity ≥ 2.5× baseline
   (plus minimum volume). A constantly busy chat produces no false peaks.
4. Adjacent hot buckets merge into one peak; score = activity above baseline.
5. Clips start 20 s before the burst (chat reacts late), end 10 s after, 30–60 s long,
   never overlapping, ranked by score.

## Vertical layouts (`--layout`)

| Layout | Result |
|---|---|
| `blur` (default) | full 16:9 frame centered over a blurred, zoomed copy of itself |
| `crop` | centered 9:16 crop — best when the action is in the middle |
| `facecam` | `--facecam x,y,w,h` region (fractions of the frame) on top, centered gameplay below |
| `none` | keep the horizontal clip |

To find the facecam region: if the camera sits in the top-right corner taking a quarter of the
width and a third of the height, use `--facecam 0.75,0,0.25,0.33`.

## Web app

```bash
npm run app   # builds the UI and serves everything on http://localhost:5174
```

From the browser you can start an analysis from a VOD link, follow its progress, see the chat
activity chart with the detected peaks, watch each clip, approve or reject it, and re-render it
with a different layout, a tighter trim (within the original cut, at least 5 s) or a facecam
region dragged directly over the source video.

The server listens on `127.0.0.1` only and refuses foreign `Host` headers. Environment:
`PICCO_PORT` (default 5174), `PICCO_OUTPUT` (default `output`), plus the binary overrides above.
Edits live in `output/<run>/review.json`; the original horizontal cut is kept as
`clip-NN.source.mp4` so every re-render starts from it.

## Development

```bash
npm run dev:server  # API with reload on :5174
npm run dev:web     # Vite on :5173, proxies /api
npm test            # vitest
npm run coverage    # 80% thresholds
npm run typecheck   # server + web
```
