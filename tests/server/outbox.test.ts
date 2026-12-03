import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { createOutbox, outboxFolder } from '../../src/server/outbox.ts'
import { updateClipEdit } from '../../src/server/runs.ts'
import { makeRun } from './helpers.ts'

const RUN = '2936315381-20261202-105817'
const key = { runId: RUN, rank: 1 }
const NOW = new Date('2026-12-03T10:00:00Z')

describe('outbox', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-outbox-'))
    await makeRun(root, RUN)
  })
  const folder = (): string => join(root, 'da-pubblicare', outboxFolder(key))
  const outbox = () => createOutbox(root, () => NOW)

  it('saves video, description and card once the clip is approved and rendered with subtitles', async () => {
    await updateClipEdit(root, RUN, 1, { status: 'approved', subtitles: true, caption: 'Che giocata #gaming' })
    await outbox().sync(key)
    expect(existsSync(join(folder(), 'video.mp4'))).toBe(true)
    expect(await readFile(join(folder(), 'descrizione.txt'), 'utf8')).toBe('Che giocata #gaming\n')
    const card = JSON.parse(await readFile(join(folder(), 'scheda.json'), 'utf8'))
    expect(card).toMatchObject({ runId: RUN, rank: 1, caption: 'Che giocata #gaming', exportedAt: NOW.toISOString() })
  })

  it('falls back to the default caption when none was chosen', async () => {
    await updateClipEdit(root, RUN, 1, { status: 'approved', subtitles: true })
    await outbox().sync(key)
    expect((await readFile(join(folder(), 'descrizione.txt'), 'utf8')).trim().length).toBeGreaterThan(0)
  })

  it('exports nothing before the subtitled render', async () => {
    await updateClipEdit(root, RUN, 1, { status: 'approved' })
    await outbox().sync(key)
    expect(existsSync(folder())).toBe(false)
  })

  it('takes the clip back out when it is no longer approved', async () => {
    await updateClipEdit(root, RUN, 1, { status: 'approved', subtitles: true })
    await outbox().sync(key)
    await updateClipEdit(root, RUN, 1, { status: 'rejected' })
    await outbox().sync(key)
    expect(existsSync(folder())).toBe(false)
  })

  it('moves a posted clip to pubblicati', async () => {
    await updateClipEdit(root, RUN, 1, { status: 'approved', subtitles: true })
    await outbox().sync(key)
    await outbox().posted(key)
    expect(existsSync(folder())).toBe(false)
    expect(existsSync(join(root, 'pubblicati', outboxFolder(key), 'video.mp4'))).toBe(true)
  })

  it('replaces a stale copy already in pubblicati when a clip is posted again', async () => {
    await updateClipEdit(root, RUN, 1, { status: 'approved', subtitles: true })
    await outbox().sync(key)
    const stale = join(root, 'pubblicati', outboxFolder(key))
    await mkdir(stale, { recursive: true })
    await writeFile(join(stale, 'old.txt'), 'old')
    await outbox().posted(key)
    expect(existsSync(folder())).toBe(false)
    expect(existsSync(join(stale, 'video.mp4'))).toBe(true)
    expect(existsSync(join(stale, 'old.txt'))).toBe(false)
  })

  it('never touches a clip already posted', async () => {
    await updateClipEdit(root, RUN, 1, { status: 'approved', subtitles: true })
    await outbox().sync(key)
    await outbox().posted(key)
    await outbox().sync(key)
    expect(existsSync(folder())).toBe(false)
  })
})
