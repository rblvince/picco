/**
 * The sound design on the render (spec M6): each placed sound is one extra ffmpeg input, delayed to its
 * moment; the voice ducks lightly under them, then the mix goes through the usual loudness pass.
 */
import { fileURLToPath } from 'node:url'
import type { PlacedSound } from '../core/edl/sound.ts'
import type { Sound } from '../core/edl/types.ts'

/** Synthesized locally (bin/make-sfx.sh): our own work, CC0. */
const SFX_DIR = fileURLToPath(new URL('../../assets/sfx', import.meta.url))

export const sfxPath = (sound: Sound): string => `${SFX_DIR}/${sound}.wav`

/** The effects sit under the voice, not over it. */
const SFX_GAIN_DB = -4
/** Light ducking: the voice drops a few dB while an effect plays and comes back within a quarter second. */
const DUCK = 'sidechaincompress=threshold=0.05:ratio=3:attack=5:release=250'
const MS_PER_SECOND = 1000

function assertSound({ at }: PlacedSound): void {
  if (!Number.isFinite(at) || at < 0) throw new Error(`Invalid sound time "${at}"`)
}

/** The `-i` args of the sounds, to go after every other input. */
export function soundInputs(sounds: readonly PlacedSound[]): string[] {
  sounds.forEach(assertSound)
  return sounds.flatMap(({ sound }) => ['-i', sfxPath(sound)])
}

/**
 * The audio graph from `main` (the voice, already gained) to `[a]`: sounds from input `firstInput` on,
 * ducking, mix, then `tail` (loudness and fades). `duration` bounds the ducking key to the clip.
 */
export function soundMixGraph(main: string, firstInput: number, sounds: readonly PlacedSound[], duration: number, tail: string): string {
  sounds.forEach(assertSound)
  const delayed = sounds.map(
    ({ at }, i) => `[${firstInput + i}:a]adelay=${Math.round(at * MS_PER_SECOND)}:all=1,volume=${SFX_GAIN_DB}dB[s${i}]`,
  )
  const labels = sounds.map((_, i) => `[s${i}]`).join('')
  return [
    `${main}[voice]`,
    ...delayed,
    `${labels}amix=inputs=${sounds.length}:normalize=0:duration=longest,asplit=2[key][fx]`,
    `[key]apad=whole_dur=${duration.toFixed(3)}[keyp]`,
    `[voice][keyp]${DUCK}[ducked]`,
    `[ducked][fx]amix=inputs=2:normalize=0:duration=first,${tail}[a]`,
  ].join(';')
}
