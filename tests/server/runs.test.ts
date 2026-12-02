import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getRun, listRuns, mediaPath, updateClipEdit } from '../../src/server/runs.ts'
import { makeRun } from './helpers.ts'

describe('runs repository', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'picco-runs-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  describe('listRuns', () => {
    it('returns an empty list when the output folder does not exist yet', async () => {
      expect(await listRuns(join(root, 'missing'))).toEqual([])
    })

    it('summarises finished runs, newest first', async () => {
      const older = await makeRun(root, 'older')
      await makeRun(root, 'newer')
      const past = new Date('2026-01-01T00:00:00Z')
      await utimes(join(older, 'analysis.json'), past, past)

      const runs = await listRuns(root)

      expect(runs.map((r) => r.id)).toEqual(['newer', 'older'])
      expect(runs[0]).toMatchObject({ streamer: 'TestStreamer', durationSeconds: 2400, clipCount: 2, approvedCount: 0 })
    })

    it('skips folders without an analysis and names that are not run ids', async () => {
      await makeRun(root, 'good')
      await mkdir(join(root, 'in-progress'))
      await mkdir(join(root, '.hidden'))

      expect((await listRuns(root)).map((r) => r.id)).toEqual(['good'])
    })
  })

  describe('getRun', () => {
    it('returns the analysis with clips ready for review', async () => {
      await makeRun(root, 'run1')

      const run = await getRun(root, 'run1')

      expect(run.layout).toEqual({ kind: 'blur' })
      expect(run.buckets.length).toBeGreaterThan(0)
      expect(run.clips).toHaveLength(2)
      expect(run.clips[0]).toMatchObject({
        rank: 1,
        status: 'pending',
        layout: { kind: 'blur' },
        file: 'clip-01.mp4',
        sourceFile: 'clip-01.source.mp4',
      })
      expect(run.clips[0]?.sourceStart).toBe(run.clips[0]?.start)
      expect(run.clips[0]?.version).toBeGreaterThan(0)
    })

    it('uses the final clip as source for horizontal runs', async () => {
      await makeRun(root, 'flat', null)

      const run = await getRun(root, 'flat')

      expect(run.clips[0]).toMatchObject({ file: 'clip-01.mp4', sourceFile: 'clip-01.mp4', layout: null })
    })

    it('rejects unknown runs and path tricks', async () => {
      await expect(getRun(root, 'nope')).rejects.toMatchObject({ status: 404 })
      await expect(getRun(root, '../etc')).rejects.toMatchObject({ status: 400 })
    })

    it('reports a corrupt review file instead of silently dropping decisions', async () => {
      const dir = await makeRun(root, 'run1')
      await writeFile(join(dir, 'review.json'), '{"clips": 42}')

      await expect(getRun(root, 'run1')).rejects.toMatchObject({ status: 500 })
    })
  })

  describe('updateClipEdit', () => {
    it('persists the decision for one clip only', async () => {
      await makeRun(root, 'run1')

      const updated = await updateClipEdit(root, 'run1', 2, { status: 'approved' })
      const run = await getRun(root, 'run1')

      expect(updated.status).toBe('approved')
      expect(run.clips.map((c) => c.status)).toEqual(['pending', 'approved'])
      expect((await listRuns(root))[0]?.approvedCount).toBe(1)
    })

    it('merges edits with earlier ones', async () => {
      await makeRun(root, 'run1')
      await updateClipEdit(root, 'run1', 1, { status: 'approved' })

      const updated = await updateClipEdit(root, 'run1', 1, { layout: { kind: 'crop' }, start: 1785, end: 1815 })

      expect(updated).toMatchObject({ status: 'approved', layout: { kind: 'crop' }, start: 1785, end: 1815 })
    })

    it('rejects clips that do not exist', async () => {
      await makeRun(root, 'run1')

      await expect(updateClipEdit(root, 'run1', 9, { status: 'approved' })).rejects.toMatchObject({ status: 404 })
    })
  })

  describe('mediaPath', () => {
    it('resolves clip files inside the run folder', async () => {
      const dir = await makeRun(root, 'run1')

      expect(await mediaPath(root, 'run1', 'clip-01.source.mp4')).toBe(join(dir, 'clip-01.source.mp4'))
    })

    it.each(['analysis.json', 'chat.json', '../clip-01.mp4', 'clip-09.mp4'])('refuses %s', async (file) => {
      await makeRun(root, 'run1')

      await expect(mediaPath(root, 'run1', file)).rejects.toMatchObject({ status: 404 })
    })

    it('refuses a clip file that is a symlink leading out of the output folder', async () => {
      const dir = await makeRun(root, 'run1')
      const outside = await mkdtemp(join(tmpdir(), 'picco-outside-'))
      await writeFile(join(outside, 'secret.txt'), 'not a clip')
      await symlink(join(outside, 'secret.txt'), join(dir, 'clip-07.mp4'))

      await expect(mediaPath(root, 'run1', 'clip-07.mp4')).rejects.toMatchObject({ status: 404 })
      await rm(outside, { recursive: true, force: true })
    })
  })
})
