import { describe, expect, it } from 'vitest'
import { runCommand } from '../src/infra/process.ts'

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
