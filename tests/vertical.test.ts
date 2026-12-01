import { describe, expect, it } from 'vitest'
import { parseLayout, parseRegion, previewArgs, projectArgs, projectPreviewArgs, verticalArgs, verticalFilter } from '../src/infra/vertical.ts'
import { makeProject, videoLayer } from './edl/fixtures.ts'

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

describe('verticalFilter', () => {
  it('blur: blurred fill background with the full frame centered on top', () => {
    const filter = verticalFilter({ kind: 'blur' })

    expect(filter).toContain('boxblur')
    expect(filter).toContain('overlay=(W-w)/2:(H-h)/2')
    expect(filter).toContain('1080:1920')
    expect(filter.endsWith('[v]')).toBe(true)
  })

  it('crop: centered 9:16 crop', () => {
    const filter = verticalFilter({ kind: 'crop' })

    expect(filter).toContain('crop=')
    expect(filter).toContain('scale=1080:1920')
    expect(filter).not.toContain('boxblur')
  })

  it('facecam: stacks the camera region above the gameplay', () => {
    const filter = verticalFilter({ kind: 'facecam', cam: { x: 0.7, y: 0.05, width: 0.25, height: 0.3 } })

    expect(filter).toContain('crop=w=iw*0.2500:h=ih*0.3000:x=iw*0.7000:y=ih*0.0500')
    expect(filter).toContain('vstack')
    expect(filter).toContain('1080:768')
    expect(filter).toContain('1080:1152')
  })
})

describe('verticalFilter: new layouts', () => {
  const cam = { x: 0.7, y: 0.05, width: 0.25, height: 0.3 }

  it('blurzoom: blurred background with the frame enlarged so the bands are thinner', () => {
    const filter = verticalFilter({ kind: 'blurzoom' })

    expect(filter).toContain('boxblur')
    expect(filter).toContain('scale=1404:-2,crop=1080:ih')
    expect(filter.endsWith('[v]')).toBe(true)
  })

  it('zoom: 9:16 crop with a slow capped punch-in at a steady frame rate', () => {
    const filter = verticalFilter({ kind: 'zoom' })

    expect(filter).toContain('fps=30')
    expect(filter).toContain("zoompan=z='min(1+")
    expect(filter).toContain('s=1080x1920')
  })

  it('pip: full-screen gameplay with the framed camera overlaid near the top', () => {
    const filter = verticalFilter({ kind: 'pip', cam })

    expect(filter).toContain('crop=w=iw*0.2500:h=ih*0.3000:x=iw*0.7000:y=ih*0.0500')
    expect(filter).toContain('pad=')
    expect(filter).toContain('overlay=')
    expect(filter).toContain('scale=1080:1920')
  })

  it('reaction: a big camera above a short gameplay strip', () => {
    const filter = verticalFilter({ kind: 'reaction', cam })

    expect(filter).toContain('vstack')
    expect(filter).toContain('crop=1080:1152,setsar=1[cam]')
    expect(filter).toContain('1080:768,setsar=1[game]')
  })

  it('keeps the karaoke subtitles on every layout', () => {
    for (const layout of [{ kind: 'blurzoom' }, { kind: 'zoom' }, { kind: 'pip', cam }, { kind: 'reaction', cam }] as const) {
      expect(verticalFilter(layout, { subtitlesPath: '/tmp/c.ass' }).endsWith("ass=filename='/tmp/c.ass',format=yuv420p[v]")).toBe(true)
    }
  })
})

describe('verticalFilter: punch-in at the chat peak', () => {
  it('zooms in quickly at the peak second, before the subtitles are burned in', () => {
    const filter = verticalFilter({ kind: 'blur' }, { subtitlesPath: '/tmp/c.ass', peakSeconds: 4.5 })

    expect(filter).toMatch(/fps=30,zoompan=z='1\+0\.08\*min\(1,max\(0,\(in\/30-4\.500\)/)
    expect(filter.indexOf('zoompan')).toBeLessThan(filter.indexOf('ass='))
    expect(filter.endsWith(',format=yuv420p[v]')).toBe(true)
  })

  it('has no punch-in without a peak, and refuses a peak that is not a time', () => {
    expect(verticalFilter({ kind: 'crop' }, { subtitlesPath: '/tmp/c.ass' })).not.toContain('zoompan')
    expect(() => verticalFilter({ kind: 'crop' }, { peakSeconds: Number.NaN })).toThrow(/peak/i)
    expect(() => verticalFilter({ kind: 'crop' }, { peakSeconds: -1 })).toThrow(/peak/i)
  })

  it('passes the peak through verticalArgs', () => {
    const args = verticalArgs('in.mp4', { kind: 'crop' }, 'out.mp4', undefined, { subtitlesPath: '/tmp/c.ass', peakSeconds: 2 })
    expect(args[args.indexOf('-filter_complex') + 1]).toContain('in/30-2.000')
  })
})

describe('verticalFilter: loop ending', () => {
  it('dissolves the last 0.35 s into the first frame, under the subtitles', () => {
    const filter = verticalFilter({ kind: 'blur' }, { subtitlesPath: '/tmp/c.ass', loopDuration: 10 })

    expect(filter).toContain('trim=end_frame=1')
    expect(filter).toContain('[loopmain]tpad=stop_mode=clone:stop_duration=0.350[loopbody]')
    expect(filter).toContain('xfade=transition=fade:duration=0.350:offset=9.650')
    expect(filter.indexOf('xfade')).toBeLessThan(filter.indexOf('ass='))
    expect(filter.endsWith(',format=yuv420p[v]')).toBe(true)
  })

  it('loops after the punch-in, so the replay starts on the plain frame', () => {
    const filter = verticalFilter({ kind: 'crop' }, { peakSeconds: 2, loopDuration: 10 })
    expect(filter.indexOf('zoompan')).toBeLessThan(filter.indexOf('xfade'))
  })

  it('has no loop by default and refuses a clip too short to loop', () => {
    expect(verticalFilter({ kind: 'crop' }, { subtitlesPath: '/tmp/c.ass' })).not.toContain('xfade')
    expect(() => verticalFilter({ kind: 'crop' }, { loopDuration: Number.NaN })).toThrow(/loop/i)
    expect(() => verticalFilter({ kind: 'crop' }, { loopDuration: 0.5 })).toThrow(/loop/i)
  })

  it('fades the audio out at the end and back in at the start, so the replay never clicks', () => {
    const args = verticalArgs('in.mp4', { kind: 'crop' }, 'out.mp4', { offset: 0, duration: 10 }, { loopDuration: 10 })
    expect(args[args.indexOf('-af') + 1]).toBe('loudnorm=I=-14:TP=-1.5:LRA=11,afade=t=in:d=0.080,afade=t=out:st=9.700:d=0.300')
    const plain = verticalArgs('in.mp4', { kind: 'crop' }, 'out.mp4')
    expect(plain[plain.indexOf('-af') + 1]).toBe('loudnorm=I=-14:TP=-1.5:LRA=11')
  })
})

describe('previewArgs', () => {
  it('renders a single frame at the requested second, without audio', () => {
    const args = previewArgs('/in/src.mp4', { kind: 'zoom' }, '/out/p.jpg', 3.25)

    expect(args.slice(2, 6)).toEqual(['-ss', '3.250', '-i', '/in/src.mp4'])
    expect(args).toEqual(expect.arrayContaining(['-frames:v', '1', '-an']))
    expect(args.at(-1)).toBe('/out/p.jpg')
  })
})

describe('verticalArgs', () => {
  it('renders with the filter graph and keeps audio when present', () => {
    const args = verticalArgs('/in/clip.source.mp4', { kind: 'blur' }, '/out/clip.mp4')

    expect(args.slice(0, 5)).toEqual(['-hide_banner', '-y', '-i', '/in/clip.source.mp4', '-filter_complex'])
    expect(args).toEqual(expect.arrayContaining(['-map', '[v]', '0:a?']))
    expect(args.at(-1)).toBe('/out/clip.mp4')
  })

  it('normalises loudness to the TikTok target of about -14 LUFS', () => {
    const args = verticalArgs('/in/clip.source.mp4', { kind: 'blur' }, '/out/clip.mp4')
    const filter = args[args.indexOf('-af') + 1] ?? ''

    expect(filter).toMatch(/^loudnorm=I=-14:/)
    expect(args).toEqual(expect.arrayContaining(['-ar', '48000']))
  })
})

describe('verticalArgs with a trim', () => {
  it('seeks before the input and limits the duration', () => {
    const args = verticalArgs('in.mp4', { kind: 'crop' }, 'out.mp4', { offset: 4.5, duration: 30 })

    expect(args.slice(2, 8)).toEqual(['-ss', '4.500', '-i', 'in.mp4', '-t', '30.000'])
    expect(args.at(-1)).toBe('out.mp4')
  })
})

describe('verticalFilter with subtitles', () => {
  it('burns the ASS script in after the layout, before the pixel format', () => {
    for (const layout of [{ kind: 'blur' }, { kind: 'crop' }] as const) {
      const filter = verticalFilter(layout, { subtitlesPath: '/out/run-1/clip-01.ass' })
      expect(filter.endsWith("ass=filename='/out/run-1/clip-01.ass',format=yuv420p[v]")).toBe(true)
    }
  })

  it('leaves the graph unchanged without subtitles', () => {
    expect(verticalFilter({ kind: 'blur' })).not.toContain('ass=')
  })

  it('refuses subtitle paths that could break out of the filter graph', () => {
    expect(() => verticalFilter({ kind: 'blur' }, { subtitlesPath: "/tmp/x',drawbox[v]" })).toThrow(/subtitle path/i)
    expect(() => verticalFilter({ kind: 'blur' }, { subtitlesPath: 'C:/tmp/x.ass' })).toThrow(/subtitle path/i)
  })

  it('passes the subtitles through verticalArgs', () => {
    const args = verticalArgs('in.mp4', { kind: 'crop' }, 'out.mp4', undefined, { subtitlesPath: '/out/clip-01.ass' })
    expect(args[args.indexOf('-filter_complex') + 1]).toContain("ass=filename='/out/clip-01.ass'")
  })
})

describe('cuts', () => {
  const keep = [{ start: 0, end: 10 }, { start: 14, end: 20 }]
  const args = verticalArgs('in.mp4', { kind: 'blur' }, 'out.mp4', { offset: 5, duration: 20 }, { keep, loopDuration: 16 })
  const filter = args[args.indexOf('-filter_complex') + 1] ?? ''

  it('joins the kept parts of video and audio before the layout', () => {
    expect(filter).toContain('[0:v]trim=start=0.000:end=10.000,setpts=PTS-STARTPTS[k0v]')
    expect(filter).toContain('[0:a]atrim=start=14.000:end=20.000,asetpts=PTS-STARTPTS[k1a]')
    expect(filter).toContain('[k0v][k0a][k1v][k1a]concat=n=2:v=1:a=1[cutv][cuta]')
    expect(filter).toContain('[cutv]split=2[bg][fg]')
    expect(filter).not.toMatch(/\[0:v\]split/)
  })

  it('finishes the joined audio inside the graph', () => {
    expect(filter).toMatch(/\[cuta\]loudnorm=I=-14:TP=-1\.5:LRA=11,afade=t=in:d=0\.080,afade=t=out:st=15\.700:d=0\.300\[a\]$/)
    expect(args).toContain('[a]')
    expect(args).not.toContain('0:a?')
    expect(args).not.toContain('-af')
  })

  it('leaves the plain render untouched without cuts', () => {
    const plain = verticalArgs('in.mp4', { kind: 'blur' }, 'out.mp4', { offset: 5, duration: 20 }, { keep: [] })
    expect(plain).toContain('0:a?')
    expect(plain.join(' ')).not.toContain('concat')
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
    const cut = { ...project, cuts: [{ start: 115, end: 120 }] }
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
    expect(filter).toContain('zoompan=')
    expect(filter).toContain('xfade=transition=fade')
    expect(filter.endsWith("ass=filename='/tmp/x.ass',format=yuv420p[v]")).toBe(true)
    expect(projectArgs('in.mp4', project, 'out.mp4', { peakSeconds: 4 }).join(' ')).not.toContain('zoompan')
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
    const project = makeProject([videoLayer('game')], { cuts: [{ start: 112, end: 118 }] })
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
