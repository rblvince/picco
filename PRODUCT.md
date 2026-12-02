# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
A single operator (the project owner) running Picco locally on a Mac desktop browser at
http://127.0.0.1:5174. They clip Italian Twitch streamers' VODs and publish the best moments
to the TikTok account @createtrueassets. Usage is one clip at a time: review a clip, adjust it,
caption it, send it to TikTok as a draft, then move to the next.

## Product Purpose
Picco reads a Twitch VOD's chat replay, finds the moments where chat explodes, and cuts them
into vertical 9:16 clips (subtitles, progress bar, loudness-normalised) ready for TikTok,
downloading only the minutes it needs. Success: going from a VOD link to drafts in the TikTok
inbox with as little friction and scrolling as possible.

## Positioning
Peaks are found from the audience's reaction (chat activity), not from video analysis: the
chat graph and the per-clip hype score are the product's own evidence.

## Operating Context
- Flow: Home (new analysis: VOD link, clip count, layout) → run page (chat activity graph,
  clip list) → per-clip review (approve / discard) → editor (trim start/end, layout: blur,
  centre crop, facecam + game, horizontal; automatic subtitles) → TikTok (caption, send as draft).
- Analyses and re-renders are long-running jobs; renders with subtitles take time.
- TikTok requires subtitles before sending; captions default to a streamer template and can be
  proposed by Claude (optional, disabled without an API key) or written in session by Jarvis.

## Capabilities and Constraints
- Local-only Express 5 API + React 19 / Vite 7 / Tailwind 4 SPA; Italian UI copy.
- Caption limit 2200 characters. One render per clip at a time. One analysis job at a time.
- The redesign must keep every existing function; no feature is sacred in its presentation.

## Brand Commitments
- Name: Picco. Tagline in UI: "clip dai picchi della chat". README brand assets in `docs/brand/`.

## Evidence on Hand
Real saved runs in `output/` (e.g. MarcoMerrino, DarioMocciaTwitch) with rendered clips and
chat data. No testimonials or metrics; none to be invented.

## Product Principles
1. One clip in focus at a time; the next action is always obvious.
2. Status at a glance: approved, subtitled, captioned, sent.
3. The chat's reaction is the evidence; show it, don't decorate it.
4. Elegant and calm: a tool used for long sessions, not a dashboard of widgets.
