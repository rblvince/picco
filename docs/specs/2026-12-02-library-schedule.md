# Library and publishing calendar

Status: proposed, 2026-12-02.

## Goal

Approved clips are kept in one library across all runs, sent to TikTok drafts on a fixed weekly
calendar, and the record of what was sent survives a server restart.

User decisions (2026-12-02):
- At the scheduled time Picco sends the clip to the TikTok **inbox (draft)** with its caption; the
  user finishes it in the app. No direct post (scope stays `user.info.basic,video.upload`).
- Calendar = **fixed weekly slots + a queue**: approved clips join the queue and take the next free slot.
- "Save" = a **Library page** in the app, persisted on disk. No copy of the MP4 files.

## Model

`output/.picco/library.json` (atomic write, one writer queue, zod-validated on read; damaged file
kept as `.bad`, like projects):

```ts
type EntryState = 'queued' | 'sending' | 'inbox' | 'published' | 'failed'
interface LibraryEntry {
  runId: string; rank: number          // key
  state: EntryState
  position: number                     // order inside the queue (queued only)
  caption: string                      // snapshot taken when sent
  approvedAt: string
  sentAt: string | null; publishId: string | null
  publishedAt: string | null           // set by TikTok status or by the user
  error: string | null
}
interface Schedule {
  timezone: 'Europe/Rome'
  slots: { days: Weekday[]; time: 'HH:MM' }[]   // e.g. every day 13:00 and 19:00
  paused: boolean
}
```

`output/.picco/schedule.json` holds the schedule. The video file is not copied: the entry points at
the run's clip, so a re-render before the slot sends the newest cut.

## Behaviour

- **Enqueue:** approving a clip adds it at the end of the queue. Un-approving or rejecting a queued
  clip removes it. Clips already sent stay in the archive whatever happens to the run.
- **Times are derived:** the queue is ordered; each queued clip shows the slot it will take
  (`nextSlots(schedule, now, n)`), never a stored date. Reordering moves the times with it.
- **Scheduler:** a 60 s tick in the server. When a slot is due, it sends the first *eligible*
  queued clip (file present, rendered with subtitles) through the existing publisher. Ineligible
  clips are skipped and flagged in the UI, not dropped.
- **Missed slots** (Mac asleep, server off): on the next tick at most **one** clip is sent,
  never a burst. The rest wait for their slots.
- **Failure:** the entry goes to `failed` with the reason. It is not retried automatically. The user can
  put it back in the queue or send it now.
- **Published:** the status poll may report `PUBLISH_COMPLETE` after the user posts the draft.
  Until TikTok confirms, the user can also mark the entry *published* by hand.
- **Send now:** one button sends a queued clip immediately (same 409 lock as today).
- Pause stops the scheduler without touching the queue.

## API (envelope `{success, data, error}`)

- `GET /api/library` → entries plus the computed next slot for each queued one
- `PATCH /api/library/:runId/:rank` → `{ position }` | `{ state: 'queued' }` (requeue) | `{ published: true }`
- `POST /api/library/:runId/:rank/send` → send now
- `GET|PUT /api/schedule` → schedule, validated (time `HH:MM`, at least one day per slot)

## UI

New page `#/libreria`, linked from the header:
1. **Calendario** — slot editor (days + time), pause switch, "prossimo invio: lun 13:00".
2. **In coda** — ordered list with thumbnail, streamer, caption, assigned slot, warnings
   (no subtitles), move up/down, remove, send now.
3. **Archivio** — sent and published clips, newest first: state, date, caption (copy button).

## Risks / to verify

- TikTok allows at most **5 pending shares in any 24 h** per account (Upload reference, checked
  2026-12-02; error `spam_risk_too_many_pending_share`). The scheduler skips a slot when 5 clips were
  sent in the last 24 h, and the schedule refuses more than 5 slots a day. Default: 2 a day (13:00, 19:00).
- The scheduler runs only while the Picco server runs and the Mac is awake. A launchd agent to keep
  the server up is out of scope (possible follow-up).
- Token expiry: refresh already exists; a refresh failure marks the entry `failed` with a clear
  "ricollega TikTok" message.

## Phases (one commit each, TDD)

- **L1** core: `nextSlots`, queue ordering, eligibility (pure functions).
- **L2** library and schedule stores (atomic, queued writes, `.bad` recovery).
- **L3** scheduler and publisher integration: results persisted, enqueue on approval.
- **L4** API routes and schemas.
- **L5** Library page UI.
- **L6** review, quality gate, real E2E with one draft sent to @createtrueassets.
