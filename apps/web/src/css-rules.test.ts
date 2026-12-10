import { describe, expect, it } from 'vitest'
import { findCssProblems } from '../../../scripts/css-rules.ts'

describe('css-rules: iOS layout traps', () => {
  it('flags 100vh in css and tsx with the line', () => {
    expect(findCssProblems('a.css', '.a {\n  height: 100vh;\n}')).toEqual([
      expect.stringContaining('a.css:2:'),
    ])
    expect(findCssProblems('a.tsx', "const s = { height: '100vh' }")).toHaveLength(1)
  })

  it('allows dvh and svh and ignores comments', () => {
    expect(findCssProblems('a.css', '.a { height: 100dvh; min-height: 100svh; }')).toEqual([])
    expect(findCssProblems('a.css', '/* was 100vh */\n.a { color: red; }')).toEqual([])
  })

  it('flags a sideways scroller without overflow-y', () => {
    const problems = findCssProblems(
      'a.css',
      '.a { color: red; }\n\n.strip {\n  overflow-x: auto;\n}',
    )
    expect(problems).toEqual([expect.stringContaining('a.css:3: ".strip"')])
  })

  it('accepts overflow-y, the overflow shorthand and nested media rules', () => {
    expect(findCssProblems('a.css', '.a { overflow-x: scroll; overflow-y: hidden; }')).toEqual([])
    expect(findCssProblems('a.css', '.a { overflow: auto; }')).toEqual([])
    expect(
      findCssProblems(
        'a.css',
        '@media (min-width: 900px) {\n  .a {\n    overflow-x: auto;\n  }\n}',
      ),
    ).toHaveLength(1)
  })
})
