import type { Mood } from '@nightjar/shared'
import type { CSSProperties } from 'react'

const mouths: Record<Mood, string> = {
  1: 'M13 28.5Q20 22.5 27 28.5',
  2: 'M14 27Q20 24.6 26 27',
  3: 'M14 26H26',
  4: 'M14 25Q20 28.6 26 25',
  5: 'M13 24Q20 31.5 27 24',
}

interface MoodFaceProps {
  value: Mood
  /** `plain` is the muted line, `on` the selected face, `tint` the small one on chips and cards. */
  look?: 'plain' | 'on' | 'tint'
}

export function MoodFace({ value, look = 'plain' }: MoodFaceProps) {
  const style = { '--mc': `var(--mood-${String(value)})` } as CSSProperties
  return (
    <svg
      className={look === 'plain' ? 'fc' : `fc ${look}`}
      viewBox="0 0 40 40"
      style={style}
      aria-hidden="true"
    >
      <circle className="o" cx="20" cy="20" r="17" />
      <circle className="f" cx="14.5" cy="16" r="1.9" />
      <circle className="f" cx="25.5" cy="16" r="1.9" />
      <path className="mo" d={mouths[value]} />
    </svg>
  )
}
