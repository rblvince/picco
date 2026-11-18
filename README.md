# Picco

Finds the moments of a Twitch VOD where chat explodes and cuts them into clips.

```
Twitch VOD ─► chat (TwitchDownloaderCLI) ─► peak detection ─► clip sections (yt-dlp) ─► clip-01.mp4 …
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
```

Output goes to `output/<vod-id>/`: `clip-01.mp4` (best first) … and `analysis.json`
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

## Development

```bash
npm test          # vitest
npm run coverage  # 80% thresholds
npm run typecheck
```
