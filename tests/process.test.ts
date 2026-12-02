import { describe, expect, it } from 'vitest'
import { createCommandRunner, runCommand } from '../src/infra/process.ts'

describe('runCommand', () => {
  it('resolves with stdout on success', async () => {
    const result = await runCommand(process.execPath, ['-e', 'process.stdout.write("ok")'])

    expect(result.stdout).toBe('ok')
  })

  it('passes arguments literally without a shell', async () => {
    const result = await runCommand(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', '$(whoami); echo hi'])

    expect(result.stdout).toBe('$(whoami); echo hi')
  })

  it('rejects with the exit code and stderr tail on failure', async () => {
    await expect(
      runCommand(process.execPath, ['-e', 'process.stderr.write("boom"); process.exit(3)']),
    ).rejects.toThrow(/exit code 3.*boom/s)
  })

  it('rejects with a helpful message when the binary is missing', async () => {
    await expect(runCommand('picco-binary-that-does-not-exist', [])).rejects.toThrow(/not found/)
  })
})

describe('createCommandRunner', () => {
  it('refuses a concurrency cap that would let nothing run', () => {
    expect(() => createCommandRunner({ maxConcurrent: 0 })).toThrow(/at least 1/)
    expect(() => createCommandRunner({ maxConcurrent: 1.5 })).toThrow(/at least 1/)
  })

  it('names the signal that killed a command instead of a null exit code', async () => {
    await expect(runCommand(process.execPath, ['-e', 'process.kill(process.pid, "SIGTERM")'])).rejects.toThrow(/killed by SIGTERM/)
  })

  it('kills a command that outlives its time limit', async () => {
    const run = createCommandRunner({ timeoutMs: 200 })
    const started = Date.now()

    await expect(run(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'])).rejects.toThrow(/timed out after 0\.2 s/)
    expect(Date.now() - started).toBeLessThan(5000)
  })

  it('runs at most the given number of commands at once and queues the rest', async () => {
    const run = createCommandRunner({ maxConcurrent: 2 })
    const script = 'const fs = require("node:fs"); fs.appendFileSync(process.argv[1], "+"); setTimeout(() => fs.appendFileSync(process.argv[1], "-"), 150)'
    const { mkdtemp, readFile } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const log = join(await mkdtemp(join(tmpdir(), 'picco-runner-')), 'log')

    await Promise.all(Array.from({ length: 4 }, () => run(process.execPath, ['-e', script, log])))

    const trace = await readFile(log, 'utf8')
    let open = 0
    let peak = 0
    for (const step of trace) {
      open += step === '+' ? 1 : -1
      peak = Math.max(peak, open)
    }
    expect(trace.length).toBe(8)
    expect(peak).toBe(2)
  })

  it('frees its slot when a command fails', async () => {
    const run = createCommandRunner({ maxConcurrent: 1 })
    await expect(run('picco-binary-that-does-not-exist', [])).rejects.toThrow(/not found/)
    await expect(run(process.execPath, ['-e', 'process.stdout.write("ok")'])).resolves.toMatchObject({ stdout: 'ok' })
  })
})
