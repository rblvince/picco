import { withColdOpen } from '../src/core/edl/cold-open.ts'
import type { Appearance } from '../src/core/mascot.ts'
import { describe, expect, it } from 'vitest'
import { parseLayout, parseRegion, projectArgs, projectPreviewArgs, sfxPath } from '../src/infra/vertical.ts'
import { cutsOf, makeProject, rangeOf, videoLayer } from './edl/fixtures.ts'

describe('parseRegion', () => {
  it('parses x,y,w,h fractions of the frame', () => {
    expect(parseRegion('0.7,0.05,0.25,0.3')).toEqual({ x: 0.7, y: 0.05, width: 0.25, height: 0.3 })
  })

  it.each(['0.8,0.1,0.3,0.2', '0,0,0,0.5', '-0.1,0,0.5,0.5', '0.1,0.1,0.2', 'a,b,c,d', '0.1,0.1,0.2,0.2;rm'])(
    'rejects invalid region %s',
    (input) => {
      expect(() => parseRegion(input)).toThrow(/facecam region/i)
    },
  )
})

describe('parseLayout', () => {
  it('defaults to the blurred background layout', () => {
    expect(parseLayout(undefined, undefined)).toEqual({ kind: 'blur' })
  })

  it('accepts crop and none', () => {
    expect(parseLayout('crop', undefined)).toEqual({ kind: 'crop' })
    expect(parseLayout('none', undefined)).toBeNull()
  })

  it('builds a facecam layout from the region', () => {
    expect(parseLayout('facecam', '0,0,0.3,0.3')).toEqual({
      kind: 'facecam',
      cam: { x: 0, y: 0, width: 0.3, height: 0.3 },
    })
  })

  it('implies facecam when only a region is given', () => {
    expect(parseLayout(undefined, '0,0,0.3,0.3')?.kind).toBe('facecam')
  })

  it('requires a region for facecam', () => {
    expect(() => parseLayout('facecam', undefined)).toThrow(/--facecam/)
  })

  it('rejects unknown layouts', () => {
    expect(() => parseLayout('spin', undefined)).toThrow(/layout/)
  })

  it('accepts the new layouts, with a region where the camera is needed', () => {
    expect(parseLayout('blurzoom', undefined)).toEqual({ kind: 'blurzoom' })
    expect(parseLayout('zoom', undefined)).toEqual({ kind: 'zoom' })
    expect(parseLayout('pip', '0,0,0.3,0.3')).toEqual({ kind: 'pip', cam: { x: 0, y: 0, width: 0.3, height: 0.3 } })
    expect(parseLayout('reaction', '0,0,0.3,0.3')?.kind).toBe('reaction')
    expect(() => parseLayout('pip', undefined)).toThrow(/--facecam/)
  })
})

const graphOf = (args: readonly string[]): string => args[args.indexOf('-filter_complex') + 1] ?? ''
const audioOf = (args: readonly string[]): string => args[args.indexOf('-af') + 1] ?? ''
const LOUDNORM = 'loudnorm=I=-14:TP=-1.5:LRA=11'

describe('projectArgs: punch-in at the chat peak', () => {
  const punchOnly = makeProject(undefined, { finish: { ...makeProject().finish, loop: false } })

  it('eases in at the peak second with a sub-pixel zoom, before the burned script', () => {
    const filter = graphOf(projectArgs('in.mp4', punchOnly, 'out.mp4', { subtitlesPath: '/tmp/c.ass', peakSeconds: 4.5 }))

    expect(filter).toContain('fps=30,scale=w=')
    expect(filter).toContain('eval=frame')
    expect(filter).toContain('(n/30-4.500)')
    expect(filter).toContain('crop=1080:1920:')
    expect(filter).not.toContain('zoompan')
    expect(filter.indexOf('eval=frame')).toBeLessThan(filter.indexOf('ass='))
    expect(filter.endsWith(',format=yuv420p[v]')).toBe(true)
  })

  it('keeps a 60 fps source at 60 fps, so the motion stays fluid', () => {
    const smooth = { ...punchOnly, source: { ...punchOnly.source, fps: 60 } }
    const filter = graphOf(projectArgs('in.mp4', smooth, 'out.mp4', { peakSeconds: 4.5 }))
    expect(filter).toContain('fps=60,scale=w=')
    expect(filter).toContain('(n/60-4.500)')
  })

  it('shakes the picture for a few frames on the peak, inside the scaled picture', () => {
    const filter = graphOf(projectArgs('in.mp4', punchOnly, 'out.mp4', { peakSeconds: 4.5 }))
    const crop = filter.slice(filter.indexOf('crop=1080:1920:'))
    expect(crop).toContain('between(n/30,4.500,4.600)')
    expect(crop).toMatch(/sin\(/)
    expect(crop).toMatch(/^crop=1080:1920:'max\(0,min\(iw-1080,/)
  })

  it('does not shake on the emphases, only on the peak', () => {
    const filter = graphOf(projectArgs('in.mp4', punchOnly, 'out.mp4', { emphasisSeconds: [2] }))
    expect(filter).toContain('eval=frame')
    expect(filter).not.toContain('sin(')
  })

  it('has no punch-in without a peak, and refuses a peak that is not a time', () => {
    expect(graphOf(projectArgs('in.mp4', punchOnly, 'out.mp4'))).not.toContain('eval=frame')
    expect(() => projectArgs('in.mp4', punchOnly, 'out.mp4', { peakSeconds: Number.NaN })).toThrow(/peak/i)
    expect(() => projectArgs('in.mp4', punchOnly, 'out.mp4', { peakSeconds: -1 })).toThrow(/peak/i)
  })
})

describe('projectArgs: visual rhythm (M5)', () => {
  const plain = makeProject(undefined, {
    segments: [
      { id: 'a', source: { start: 110, end: 115 } },
      { id: 'b', source: { start: 118, end: 130 } },
    ],
    finish: { ...makeProject().finish, punchIn: false, loop: false },
  })

  it('renders exactly as before when no rhythm is asked for', () => {
    expect(graphOf(projectArgs('in.mp4', plain, 'out.mp4'))).not.toContain('eval=frame')
  })

  it('pushes in slowly through each shot and starts the next one wide, instead of stepping the frame', () => {
    const filter = graphOf(projectArgs('in.mp4', { ...plain, finish: { ...plain.finish, zoomCuts: true } }, 'out.mp4'))
    expect(filter).toContain('if(gte(n/30,5.000),n/30-5.000,n/30)')
    expect(filter).not.toContain('1.12')
  })

  it('starts a new shot where a cold open hands over to the clip proper', () => {
    const opened = withColdOpen({ ...plain, finish: { ...plain.finish, zoomCuts: true } }, { start: 120, end: 121.5 })
    expect(graphOf(projectArgs('in.mp4', opened, 'out.mp4'))).toContain('if(gte(n/30,1.500),n/30-1.500,')
  })

  it('punches in on each emphasis even without the chat peak switch', () => {
    const filter = graphOf(projectArgs('in.mp4', plain, 'out.mp4', { emphasisSeconds: [2, 9.5] }))
    expect(filter).toContain('(n/30-2.000)')
    expect(filter).toContain('(n/30-9.500)')
  })

  it('centres the zoom on the cam when the layout has one', () => {
    const split = { ...plain, layers: [videoLayer('game'), videoLayer('cam', { box: { width: 1080, height: 760 }, transform: { x: 540, y: 380, scale: 1, rotation: 0, opacity: 1 } })] }
    const filter = graphOf(projectArgs('in.mp4', split, 'out.mp4', { emphasisSeconds: [2] }))
    expect(filter).toContain(":'max(0,min(ih-1920,380*ih/1920-960))'")
  })
})

describe('projectArgs: loop ending', () => {
  const looped = makeProject(undefined, { finish: { ...makeProject().finish, punchIn: false } })

  it('dissolves the last 0.35 s into the first frame, under the burned script', () => {
    const filter = graphOf(projectArgs('in.mp4', looped, 'out.mp4', { subtitlesPath: '/tmp/c.ass' }))

    expect(filter).toContain('trim=end_frame=1')
    expect(filter).toContain('[loopmain]tpad=stop_mode=clone:stop_duration=0.350[loopbody]')
    expect(filter).toContain('xfade=transition=fade:duration=0.350:offset=29.650')
    expect(filter.indexOf('xfade')).toBeLessThan(filter.indexOf('ass='))
  })

  it('loops after the punch-in, so the replay starts on the plain frame', () => {
    const filter = graphOf(projectArgs('in.mp4', makeProject(), 'out.mp4', { peakSeconds: 2 }))
    expect(filter.indexOf('eval=frame')).toBeLessThan(filter.indexOf('xfade'))
  })

  it('fades the audio out at the end and back in at the start, so the replay never clicks', () => {
    expect(audioOf(projectArgs('in.mp4', looped, 'out.mp4'))).toBe(`volume=0.00dB,${LOUDNORM},afade=t=in:d=0.080,afade=t=out:st=29.700:d=0.300`)
    const plain = makeProject(undefined, { finish: { ...looped.finish, loop: false } })
    expect(audioOf(projectArgs('in.mp4', plain, 'out.mp4'))).toBe(`volume=0.00dB,${LOUDNORM}`)
    expect(graphOf(projectArgs('in.mp4', plain, 'out.mp4'))).not.toContain('xfade')
  })

  it('refuses a clip too short to loop', () => {
    const short = makeProject(undefined, { ...rangeOf({ start: 110, end: 110.5 }), finish: looped.finish })
    expect(() => projectArgs('in.mp4', short, 'out.mp4')).toThrow(/loop/i)
  })
})

describe('projectArgs: audio and burned script', () => {
  const project = makeProject(undefined, { finish: { ...makeProject().finish, punchIn: false, loop: false } })

  it('normalises loudness to the TikTok target of about -14 LUFS at 48 kHz', () => {
    const args = projectArgs('in.mp4', project, 'out.mp4')
    expect(audioOf(args)).toContain(LOUDNORM)
    expect(args).toEqual(expect.arrayContaining(['-ar', '48000']))
  })

  it('refuses script paths that could break out of the filter graph', () => {
    expect(() => projectArgs('in.mp4', project, 'out.mp4', { subtitlesPath: "/tmp/x',drawbox[v]" })).toThrow(/subtitle path/i)
    expect(() => projectArgs('in.mp4', project, 'out.mp4', { subtitlesPath: 'C:/tmp/x.ass' })).toThrow(/subtitle path/i)
  })

  it('finishes the joined audio inside the graph when the clip has cuts', () => {
    const cut = makeProject(undefined, cutsOf([{ start: 120, end: 124 }]))
    const args = projectArgs('in.mp4', cut, 'out.mp4')
    expect(graphOf(args)).toMatch(/\[cuta\]volume=0\.00dB,loudnorm=I=-14:TP=-1\.5:LRA=11,afade=t=in:d=0\.080,afade=t=out:st=25\.700:d=0\.300\[a\]$/)
    expect(args).not.toContain('0:a?')
    expect(args).not.toContain('-af')
  })
})

describe('projectArgs: sound design (M6)', () => {
  const plain = makeProject(undefined, { finish: { ...makeProject().finish, punchIn: false, loop: false } })
  const sounds = [
    { at: 0, sound: 'whoosh' as const },
    { at: 12.5, sound: 'impact' as const },
  ]

  it('adds one input per sound after the source, the source trimmed on its own side', () => {
    const args = projectArgs('in.mp4', plain, 'out.mp4', { sounds })
    const inputs = args.flatMap((arg, i) => (arg === '-i' ? [args[i + 1]] : []))
    expect(inputs).toEqual(['in.mp4', sfxPath('whoosh'), sfxPath('impact')])
    expect(sfxPath('impact')).toMatch(/assets\/sfx\/impact\.wav$/)
    expect(args.slice(args.indexOf(sfxPath('impact')) + 1)).not.toContain('-t')
    expect(args.slice(2, 8)).toEqual(['-ss', '10.000', '-t', '30.000', '-i', 'in.mp4'])
  })

  it('delays each sound to its moment, ducks the voice under them and mixes before the loudness pass', () => {
    const args = projectArgs('in.mp4', plain, 'out.mp4', { sounds })
    const graph = graphOf(args)
    expect(graph).toContain('[1:a]adelay=0:all=1')
    expect(graph).toContain('[2:a]adelay=12500:all=1')
    expect(graph).toContain('sidechaincompress')
    expect(graph).toMatch(/amix=inputs=2:normalize=0:duration=first,loudnorm=I=-14[^;]*\[a\]$/)
    expect(args).toEqual(expect.arrayContaining(['-map', '[a]']))
    expect(args).not.toContain('-af')
  })

  it('leaves the audio path untouched without sounds', () => {
    expect(graphOf(projectArgs('in.mp4', plain, 'out.mp4', { sounds: [] }))).not.toContain('adelay')
  })

  it('refuses a sound at an impossible time', () => {
    expect(() => projectArgs('in.mp4', plain, 'out.mp4', { sounds: [{ at: Number.NaN, sound: 'impact' }] })).toThrow()
  })
})

describe('projectArgs', () => {
  const project = makeProject([videoLayer('game')], { finish: { ...makeProject().finish, punchIn: false, loop: false } })

  it('seeks to the range inside the source and renders the compiled graph', () => {
    const args = projectArgs('/in/src.mp4', project, '/out/clip.mp4')
    expect(args.slice(2, 8)).toEqual(['-ss', '10.000', '-i', '/in/src.mp4', '-t', '30.000'])
    expect(args[args.indexOf('-filter_complex') + 1]).toMatch(/^\[0:v\]null\[s0\];.*format=yuv420p\[v\]$/)
    expect(args).toEqual(expect.arrayContaining(['-map', '[v]', '0:a?']))
    expect(args.at(-1)).toBe('/out/clip.mp4')
  })

  it('joins the kept parts first when the project has cuts, and reads the picture from them', () => {
    const cut = { ...project, ...cutsOf([{ start: 115, end: 120 }]) }
    const args = projectArgs('/in/src.mp4', cut, '/out/clip.mp4')
    const graph = args[args.indexOf('-filter_complex') + 1] ?? ''
    expect(graph).toContain('[0:v]trim=start=0.000:end=5.000')
    expect(graph).toContain('[0:v]trim=start=10.000:end=30.000')
    expect(graph).toContain('[cutv]null[s0]')
    expect(graph).toMatch(/\[cuta\]volume=0\.00dB,loudnorm=I=-14:[^;]*\[a\]$/)
    expect(args).toEqual(expect.arrayContaining(['-map', '[a]']))
  })

  it('applies the finishing touches the project asks for: punch-in at the peak, loop, burned script', () => {
    const finished = makeProject()
    const graph = projectArgs('in.mp4', finished, 'out.mp4', { peakSeconds: 4, subtitlesPath: '/tmp/x.ass' })
    const filter = graph[graph.indexOf('-filter_complex') + 1] ?? ''
    expect(filter).toContain('eval=frame')
    expect(filter).toContain('xfade=transition=fade')
    expect(filter).toMatch(/ass=filename='\/tmp\/x\.ass':fontsdir='[^']+\/assets\/fonts',format=yuv420p\[v\]$/)
    expect(projectArgs('in.mp4', project, 'out.mp4', { peakSeconds: 4 }).join(' ')).not.toContain('eval=frame')
  })

  it('sets the audio gain and silences a muted clip', () => {
    const louder = projectArgs('in.mp4', { ...project, audio: { gainDb: 3.5, muted: false } }, 'out.mp4')
    expect(louder[louder.indexOf('-af') + 1]).toMatch(/^volume=3\.50dB,loudnorm=/)
    const muted = projectArgs('in.mp4', { ...project, audio: { gainDb: 3.5, muted: true } }, 'out.mp4')
    expect(muted[muted.indexOf('-af') + 1]).toMatch(/^volume=0,loudnorm=/)
  })
})

describe('projectPreviewArgs', () => {
  it('renders one frame of the project frozen at the output second, seeking the source there', () => {
    const project = makeProject([videoLayer('game')], cutsOf([{ start: 112, end: 118 }]))
    const args = projectPreviewArgs('/in/src.mp4', project, '/out/p.jpg', 4)
    expect(args.slice(2, 6)).toEqual(['-ss', '20.000', '-i', '/in/src.mp4'])
    expect(args).toEqual(expect.arrayContaining(['-frames:v', '1', '-an']))
    expect(args[args.indexOf('-filter_complex') + 1]).not.toContain('trim=start')
    expect(args[args.indexOf('-filter_complex') + 1]).toContain('trim=duration=1.0000,')
    expect(args.at(-1)).toBe('/out/p.jpg')
  })

  it('clamps a moment past the end to the last frame of the clip', () => {
    const args = projectPreviewArgs('/in/src.mp4', makeProject(), '/out/p.jpg', 99)
    expect(Number(args[args.indexOf('-ss') + 1])).toBeCloseTo(39.967, 2)
  })
})

describe('projectArgs: the mascot', () => {
  const plain = makeProject(undefined, { finish: { ...makeProject().finish, punchIn: false, loop: false } })
  const mascot: Appearance[] = [{ sheet: 'bulbo', row: 'idle', start: 0, end: 30, x: 756, y: 1184, scale: 6, loop: true }]
  const sounds = [{ at: 0, sound: 'whoosh' as const }, { at: 12.5, sound: 'impact' as const }]

  it('overlays the mascot after the subtitles', () => {
    const graph = graphOf(projectArgs('in.mp4', plain, 'out.mp4', { mascot, subtitlesPath: '/tmp/c.ass' }))
    expect(graph.indexOf('ass=filename')).toBeGreaterThan(-1)
    expect(graph.indexOf('ass=filename')).toBeLessThan(graph.indexOf('[mzs0]overlay='))
    expect(graph).toContain('[v]')
  })

  it('gives every label in the graph one producer, so the mascot never takes the layout backdrop', () => {
    const graph = graphOf(projectArgs('in.mp4', { ...plain, preset: 'cinema' }, 'out.mp4', { mascot }))
    const produced = [...graph.matchAll(/\[([a-z][a-z0-9]*)\](?=;|$)/g)].map((m) => m[1])
    expect(produced.length).toBeGreaterThan(0)
    expect(new Set(produced).size).toBe(produced.length)
  })

  it('puts the sheets after the sound effects and keeps the audio map', () => {
    const args = projectArgs('in.mp4', plain, 'out.mp4', { mascot, sounds })
    const inputs = args.flatMap((arg, i) => (arg === '-i' ? [args[i + 1]] : []))
    expect(inputs.slice(0, 3)).toEqual(['in.mp4', sfxPath('whoosh'), sfxPath('impact')])
    expect(inputs[3]).toMatch(/assets\/mascot\/bulbo\.png$/)
    expect(graphOf(args)).toContain('[3:v]')
    expect(args).toEqual(expect.arrayContaining(['-map', '[a]', '-map', '[v]']))
  })

  it('trims the source on its own side when the sheets follow it', () => {
    const args = projectArgs('in.mp4', plain, 'out.mp4', { mascot })
    expect(args.slice(2, 8)).toEqual(['-ss', '10.000', '-t', '30.000', '-i', 'in.mp4'])
  })

  it('changes nothing without a mascot', () => {
    expect(projectArgs('in.mp4', plain, 'out.mp4', { mascot: [] })).toEqual(projectArgs('in.mp4', plain, 'out.mp4'))
  })
})
