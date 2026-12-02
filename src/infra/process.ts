import { spawn } from 'node:child_process'

export interface CommandResult {
  readonly stdout: string
  readonly stderr: string
}

export type CommandRunner = (cmd: string, args: readonly string[]) => Promise<CommandResult>

const STDERR_TAIL_CHARS = 2000

export interface RunnerOptions {
  /** Kills the command after this many milliseconds; no limit when omitted. */
  readonly timeoutMs?: number
  /** At most this many commands run at once; the rest wait their turn. No cap when omitted. */
  readonly maxConcurrent?: number
}

function spawnCommand(cmd: string, args: readonly string[], timeoutMs: number | undefined): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    let timedOut = false
    const timer =
      timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true
            child.kill('SIGKILL')
          }, timeoutMs)

    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))

    child.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      const reason = error.code === 'ENOENT' ? `Command not found: ${cmd}` : `Failed to start ${cmd}: ${error.message}`
      reject(new Error(reason))
    })

    child.on('close', (code, signal) => {
      clearTimeout(timer)
      const out = Buffer.concat(stdout).toString('utf8')
      const err = Buffer.concat(stderr).toString('utf8')
      if (timedOut) return reject(new Error(`${cmd} timed out after ${(timeoutMs ?? 0) / 1000} s`))
      if (code === 0) return resolve({ stdout: out, stderr: err })
      const how = code === null ? `killed by ${signal ?? 'a signal'}` : `exit code ${code}`
      reject(new Error(`${cmd} failed with ${how}: ${err.slice(-STDERR_TAIL_CHARS).trim()}`))
    })
  })
}

/** A slot gate: `acquire` resolves when fewer than `limit` holders are active; `release` lets the next one in. */
function createGate(limit: number): { acquire: () => Promise<void>; release: () => void } {
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`maxConcurrent must be a whole number of at least 1, got ${limit}`)
  let active = 0
  let waiting: Array<() => void> = []
  return {
    acquire: () => {
      if (active < limit) {
        active += 1
        return Promise.resolve()
      }
      return new Promise((resolve) => {
        waiting = [...waiting, resolve]
      })
    },
    release: () => {
      const [next, ...rest] = waiting
      waiting = rest
      if (next) next()
      else active -= 1
    },
  }
}

/** Runs binaries with literal arguments (never through a shell), optionally time-limited and capped. */
export function createCommandRunner(options: RunnerOptions = {}): CommandRunner {
  const { timeoutMs, maxConcurrent } = options
  if (maxConcurrent === undefined) return (cmd, args) => spawnCommand(cmd, args, timeoutMs)
  const gate = createGate(maxConcurrent)
  return async (cmd, args) => {
    await gate.acquire()
    try {
      return await spawnCommand(cmd, args, timeoutMs)
    } finally {
      gate.release()
    }
  }
}

/** Runs a binary with literal arguments (never through a shell), with no time limit or cap. */
export const runCommand: CommandRunner = createCommandRunner()
