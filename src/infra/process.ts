import { spawn } from 'node:child_process'

export interface CommandResult {
  readonly stdout: string
  readonly stderr: string
}

export type CommandRunner = (cmd: string, args: readonly string[]) => Promise<CommandResult>

const STDERR_TAIL_CHARS = 2000

/** Runs a binary with literal arguments (never through a shell). */
export const runCommand: CommandRunner = (cmd, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []

    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))

    child.on('error', (error: NodeJS.ErrnoException) => {
      const reason = error.code === 'ENOENT' ? `Command not found: ${cmd}` : `Failed to start ${cmd}: ${error.message}`
      reject(new Error(reason))
    })

    child.on('close', (code) => {
      const out = Buffer.concat(stdout).toString('utf8')
      const err = Buffer.concat(stderr).toString('utf8')
      if (code === 0) {
        resolve({ stdout: out, stderr: err })
        return
      }
      reject(new Error(`${cmd} failed with exit code ${code}: ${err.slice(-STDERR_TAIL_CHARS).trim()}`))
    })
  })
