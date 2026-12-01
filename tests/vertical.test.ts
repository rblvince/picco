import { describe, expect, it } from 'vitest'
import { parseLayout, parseRegion, previewArgs, verticalArgs, verticalFilter } from '../src/infra/vertical.ts'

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
      expect(verticalFilter(layout, '/tmp/c.ass').endsWith("ass=filename='/tmp/c.ass',format=yuv420p[v]")).toBe(true)
    }
  })
})

describe('verticalFilter: punch-in at the chat peak', () => {
  it('zooms in quickly at the peak second, before the subtitles are burned in', () => {
    const filter = verticalFilter({ kind: 'blur' }, '/tmp/c.ass', 4.5)

    expect(filter).toMatch(/fps=30,zoompan=z='1\+0\.08\*min\(1,max\(0,\(in\/30-4\.500\)/)
    expect(filter.indexOf('zoompan')).toBeLessThan(filter.indexOf('ass='))
    expect(filter.endsWith(',format=yuv420p[v]')).toBe(true)
  })

  it('has no punch-in without a peak, and refuses a peak that is not a time', () => {
    expect(verticalFilter({ kind: 'crop' }, '/tmp/c.ass')).not.toContain('zoompan')
    expect(() => verticalFilter({ kind: 'crop' }, undefined, Number.NaN)).toThrow(/peak/i)
    expect(() => verticalFilter({ kind: 'crop' }, undefined, -1)).toThrow(/peak/i)
  })

  it('passes the peak through verticalArgs', () => {
    const args = verticalArgs('in.mp4', { kind: 'crop' }, 'out.mp4', undefined, '/tmp/c.ass', 2)
    expect(args[args.indexOf('-filter_complex') + 1]).toContain('in/30-2.000')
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
      const filter = verticalFilter(layout, '/out/run-1/clip-01.ass')
      expect(filter.endsWith("ass=filename='/out/run-1/clip-01.ass',format=yuv420p[v]")).toBe(true)
    }
  })

  it('leaves the graph unchanged without subtitles', () => {
    expect(verticalFilter({ kind: 'blur' })).not.toContain('ass=')
  })

  it('refuses subtitle paths that could break out of the filter graph', () => {
    expect(() => verticalFilter({ kind: 'blur' }, "/tmp/x',drawbox[v]")).toThrow(/subtitle path/i)
    expect(() => verticalFilter({ kind: 'blur' }, 'C:/tmp/x.ass')).toThrow(/subtitle path/i)
  })

  it('passes the subtitles through verticalArgs', () => {
    const args = verticalArgs('in.mp4', { kind: 'crop' }, 'out.mp4', undefined, '/out/clip-01.ass')
    expect(args[args.indexOf('-filter_complex') + 1]).toContain("ass=filename='/out/clip-01.ass'")
  })
})
