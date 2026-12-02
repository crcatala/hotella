import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createContext, type CliContext } from '../../src/cli/context.js'

// Characterizes how ctx.colors renders in a terminal: the visible text and the
// bold/foreground state of every character, plus no style leaking past the end
// of the string. It deliberately does not pin exact escape bytes, so any
// SGR-equivalent implementation passes.

type Cell = { ch: string; bold: boolean; fg: number | null }

const SGR = /\u001b\[([0-9;]*)m/y

function render(s: string): { cells: Cell[]; end: { bold: boolean; fg: number | null } } {
  let bold = false
  let fg: number | null = null
  const cells: Cell[] = []
  let i = 0
  while (i < s.length) {
    SGR.lastIndex = i
    const m = SGR.exec(s)
    if (m) {
      for (const part of (m[1] || '0').split(';')) {
        const n = Number(part)
        if (n === 0) {
          bold = false
          fg = null
        } else if (n === 1) bold = true
        else if (n === 22) bold = false
        else if ((n >= 30 && n <= 37) || (n >= 90 && n <= 97)) fg = n
        else if (n === 39) fg = null
        else throw new Error(`unexpected SGR code ${n} in ${JSON.stringify(s)}`)
      }
      i = SGR.lastIndex
      continue
    }
    cells.push({ ch: s[i], bold, fg })
    i++
  }
  return { cells, end: { bold, fg } }
}

const STYLES: Record<keyof CliContext['colors'], { bold: boolean; fg: number }> = {
  banner: { bold: true, fg: 34 },
  section: { bold: true, fg: 37 },
  command: { bold: true, fg: 36 },
  option: { bold: false, fg: 36 },
  muted: { bold: false, fg: 90 },
  success: { bold: false, fg: 32 },
  warning: { bold: false, fg: 33 },
  error: { bold: false, fg: 31 },
}

const NAMES = Object.keys(STYLES) as (keyof CliContext['colors'])[]
const TEXTS = ['hotella', 'v0.1.3', 'a\nb', ' spaced ', '✓ ', '→', 'Search hotel prices']

const originalIsTty = process.stdout.isTTY
const ENV_KEYS = ['NO_COLOR', 'FORCE_COLOR', 'NODE_DISABLE_COLORS', 'TERM'] as const
let savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {}

function setTty(value: boolean | undefined) {
  Object.defineProperty(process.stdout, 'isTTY', { value, configurable: true, writable: true })
}

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))
})

afterEach(() => {
  setTty(originalIsTty)
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
})

describe('ctx.colors with color enabled (TTY, plain format)', () => {
  function colorCtx(): CliContext {
    setTty(true)
    const ctx = createContext([], {})
    expect(ctx.output.color).toBe(true)
    return ctx
  }

  for (const name of NAMES) {
    it(`${name} styles every character and resets at the end`, () => {
      const ctx = colorCtx()
      for (const text of TEXTS) {
        const out = ctx.colors[name](text)
        const { cells, end } = render(out)
        expect(cells.map((c) => c.ch).join('')).toBe(text)
        for (const c of cells) expect({ bold: c.bold, fg: c.fg }).toEqual(STYLES[name])
        expect(end).toEqual({ bold: false, fg: null })
        expect(out).not.toBe(text)
      }
    })
  }

  it('wraps an empty string without leaking style', () => {
    const ctx = colorCtx()
    for (const name of NAMES) {
      const { cells, end } = render(ctx.colors[name](''))
      expect(cells).toEqual([])
      expect(end).toEqual({ bold: false, fg: null })
    }
  })

  it('restores the outer style after an inner styled segment', () => {
    const ctx = colorCtx()
    for (const name of NAMES) {
      const inner = ctx.colors.muted('G')
      const { cells, end } = render(ctx.colors[name](`x ${inner} y`))
      expect(cells.map((c) => c.ch).join('')).toBe('x G y')
      const outer = STYLES[name]
      expect({ bold: cells[0].bold, fg: cells[0].fg }).toEqual(outer)
      expect(cells[2].fg).toBe(90)
      expect({ bold: cells[4].bold, fg: cells[4].fg }).toEqual(outer)
      expect(end).toEqual({ bold: false, fg: null })
    }
  })

  it('keeps colors adjacent segments independent, as the banner line uses them', () => {
    const ctx = colorCtx()
    const line = `${ctx.colors.banner('hotella')} ${ctx.colors.muted('v1')}`
    const { cells, end } = render(line)
    expect(cells.map((c) => c.ch).join('')).toBe('hotella v1')
    expect(cells.slice(0, 7).every((c) => c.bold && c.fg === 34)).toBe(true)
    expect(cells[7]).toEqual({ ch: ' ', bold: false, fg: null })
    expect(cells.slice(8).every((c) => !c.bold && c.fg === 90)).toBe(true)
    expect(end).toEqual({ bold: false, fg: null })
  })

  it('still emits styles when the process environment would disable color', () => {
    // The CLI decides color itself (TTY, --no-color, NO_COLOR passed in env, format);
    // the color library must not second-guess it from process.env.
    process.env.FORCE_COLOR = '0'
    process.env.NODE_DISABLE_COLORS = '1'
    process.env.TERM = 'dumb'
    const ctx = colorCtx()
    const { cells } = render(ctx.colors.error('boom'))
    expect(cells.every((c) => c.fg === 31)).toBe(true)
  })

  it('uses glyph prefixes', () => {
    const ctx = colorCtx()
    expect(ctx.prefix).toEqual({ ok: '✓ ', warn: '⚠ ', err: '✗ ', info: 'ℹ ' })
  })
})

describe('ctx.colors with color disabled', () => {
  const cases: [string, string[], Record<string, string | undefined>, boolean | undefined][] = [
    ['not a TTY', [], {}, false],
    ['isTTY undefined', [], {}, undefined],
    ['--no-color', ['--no-color'], {}, true],
    ['NO_COLOR in env', [], { NO_COLOR: '' }, true],
    ['--json', ['--json'], {}, true],
    ['--table', ['--table'], {}, true],
  ]

  for (const [label, argv, env, tty] of cases) {
    it(`returns text unchanged (${label})`, () => {
      setTty(tty)
      process.env.FORCE_COLOR = '1'
      const ctx = createContext(argv, env)
      expect(ctx.output.color).toBe(false)
      for (const name of NAMES) {
        for (const text of [...TEXTS, '', 'x \u001b[90mG\u001b[39m y']) {
          expect(ctx.colors[name](text)).toBe(text)
        }
      }
      expect(ctx.prefix).toEqual({ ok: '[OK] ', warn: '[WARN] ', err: '[ERR] ', info: '[INFO] ' })
    })
  }

  it('a color-disabled context created after a color-enabled one stays plain', () => {
    setTty(true)
    createContext([], {})
    const plain = createContext(['--no-color'], {})
    expect(plain.colors.success('ok')).toBe('ok')
  })
})
