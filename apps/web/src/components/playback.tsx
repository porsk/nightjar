import { currentWordIndex, splitWords } from '@nightjar/shared/words'
import { findMatches } from '@nightjar/shared/search-match'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { formatDuration } from '../format.ts'
import { markedSlice } from '../highlight.tsx'
import { Icon } from './icon.tsx'

/** "Back to playback", centred in the reading pane (the whole screen on a phone). */
export function FollowPill({ label, onClick }: { label: string; onClick: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const place = () => {
      const pane = button.current?.closest('.read') ?? document.querySelector('main')
      const rect = pane?.getBoundingClientRect()
      if (rect && button.current) {
        button.current.style.left = `${String(Math.round(rect.left + rect.width / 2))}px`
      }
    }
    place()
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('resize', place)
    }
  }, [])
  return (
    <button ref={button} type="button" className="follow-pill" onClick={onClick}>
      <Icon name="down" />
      {label}
    </button>
  )
}

export type MarkMode = 'play' | 'pause' | 'off'

/** Lets the playback code move the mark between word spans without rendering the words again. */
export interface WordMarker {
  set: (index: number, mode: MarkMode) => void
  element: (index: number) => HTMLElement | null
}

const markClass = { play: 'w-now', pause: 'w-line' } as const

/** The words of a transcript as spans, built once per text. The text and its line breaks stay exactly as they are. */
export const TimedWords = memo(function TimedWords({
  text,
  markerRef,
  highlight,
}: {
  text: string
  markerRef: RefObject<WordMarker | null>
  highlight?: string | undefined
}) {
  const nodes = useMemo(() => {
    const out: (string | React.ReactElement)[] = []
    const ranges = highlight ? findMatches(text, highlight) : []
    let at = 0
    splitWords(text).forEach((word, index) => {
      if (word.start > at) out.push(text.slice(at, word.start))
      out.push(
        <span key={index} className="w" data-w={index}>
          {markedSlice(text, word.start, word.start + word.text.length, ranges)}
        </span>,
      )
      at = word.start + word.text.length
    })
    if (at < text.length) out.push(text.slice(at))
    return out
  }, [text, highlight])

  const holder = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let marked: { element: HTMLElement; mode: 'play' | 'pause' } | null = null
    const marker: WordMarker = {
      element: (index) =>
        holder.current?.parentElement?.querySelector<HTMLElement>(`[data-w="${String(index)}"]`) ??
        null,
      set: (index, mode) => {
        if (marked) marked.element.classList.remove(markClass[marked.mode])
        marked = null
        if (mode === 'off' || index < 0) return
        const element = marker.element(index)
        if (!element) return
        element.classList.add(markClass[mode])
        marked = { element, mode }
      },
    }
    markerRef.current = marker
    return () => {
      marker.set(-1, 'off')
      markerRef.current = null
    }
  }, [markerRef, nodes])

  return (
    <>
      <span ref={holder} hidden />
      {nodes}
    </>
  )
})

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const scrollerOf = (element: HTMLElement): HTMLElement | null => {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent)
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      parent.scrollHeight > parent.clientHeight
    )
      return parent
  }
  return null
}

const visibleBand = (scroller: HTMLElement | null) => {
  const area = scroller?.getBoundingClientRect()
  const tabs = document.querySelector<HTMLElement>('nav.tabs')
  const tabsTop =
    tabs && getComputedStyle(tabs).display !== 'none' ? tabs.getBoundingClientRect().top : Infinity
  return {
    top: area?.top ?? 0,
    bottom: Math.min(area?.bottom ?? window.innerHeight, tabsTop),
  }
}

const scrollKeys = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])

const isScrollKey = (event: KeyboardEvent) => {
  if (!scrollKeys.has(event.key)) return false
  const target = event.target
  if (!(target instanceof HTMLElement)) return true
  if (target.isContentEditable) return false
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return false
  if (event.key === ' ' && target.closest('button, a, [role="button"]')) return false
  return true
}

/**
 * Keeps the mark on the spoken word, scrolls it into view while following, and tells when the
 * "back to playback" pill is due. Words are never rendered again: only classes change.
 */
export function usePlaybackView({
  audioRef,
  times,
  markerRef,
  textKey,
}: {
  audioRef: RefObject<HTMLAudioElement | null>
  times: readonly number[] | null
  markerRef: RefObject<WordMarker | null>
  textKey: string
}) {
  const [playing, setPlaying] = useState(false)
  const [following, setFollowing] = useState(true)
  const [wordOut, setWordOut] = useState(false)
  const followingRef = useRef(true)
  const current = useRef(-1)

  const follow = (value: boolean) => {
    followingRef.current = value
    setFollowing(value)
  }

  const word = () => markerRef.current?.element(current.current) ?? null

  const reveal = (behavior: ScrollBehavior) => {
    const element = word()
    if (!element) return
    const scroller = scrollerOf(element)
    const band = visibleBand(scroller)
    const delta = element.getBoundingClientRect().top - (band.top + (band.bottom - band.top) / 3)
    ;(scroller ?? window).scrollBy({ top: delta, behavior })
  }

  const isOut = () => {
    const element = word()
    if (!element) return false
    const band = visibleBand(scrollerOf(element))
    const rect = element.getBoundingClientRect()
    return rect.bottom > band.bottom || rect.top < band.top
  }

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !times) return undefined
    let frame = 0
    let mode: MarkMode = 'off'
    current.current = -1

    const apply = () => {
      const index = currentWordIndex(times, audio.currentTime * 1000)
      const isPlaying = !audio.paused && !audio.ended
      const next: MarkMode =
        audio.ended || index < 0
          ? 'off'
          : isPlaying
            ? 'play'
            : audio.currentTime > 0
              ? 'pause'
              : 'off'
      if (next === mode && index === current.current) return
      const moved = index !== current.current
      mode = next
      current.current = index
      markerRef.current?.set(index, next)
      setPlaying(isPlaying)
      if (next === 'play' && moved && followingRef.current && isOut()) {
        reveal(reducedMotion() ? 'auto' : 'smooth')
      }
      if (next !== 'off') setWordOut(isOut())
    }
    const loop = () => {
      apply()
      frame = requestAnimationFrame(loop)
    }
    const start = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(loop)
    }
    const stop = () => {
      cancelAnimationFrame(frame)
      apply()
    }
    audio.addEventListener('play', start)
    audio.addEventListener('pause', stop)
    audio.addEventListener('ended', stop)
    audio.addEventListener('seeked', apply)
    audio.addEventListener('timeupdate', apply)
    if (!audio.paused) start()
    else apply()
    const marker = markerRef
    return () => {
      cancelAnimationFrame(frame)
      audio.removeEventListener('play', start)
      audio.removeEventListener('pause', stop)
      audio.removeEventListener('ended', stop)
      audio.removeEventListener('seeked', apply)
      audio.removeEventListener('timeupdate', apply)
      marker.current?.set(-1, 'off')
    }
    // reveal and isOut only read refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioRef, times, markerRef, textKey])

  useEffect(() => {
    if (!playing) return undefined
    const stopFollowing = (event?: Event) => {
      if (event?.target instanceof HTMLInputElement) return
      follow(false)
      setWordOut(isOut())
    }
    const onKey = (event: KeyboardEvent) => {
      if (isScrollKey(event)) stopFollowing()
    }
    const onScroll = () => {
      if (!followingRef.current) setWordOut(isOut())
    }
    window.addEventListener('wheel', stopFollowing, { passive: true })
    window.addEventListener('touchmove', stopFollowing, { passive: true })
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, { passive: true, capture: true })
    return () => {
      window.removeEventListener('wheel', stopFollowing)
      window.removeEventListener('touchmove', stopFollowing)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, { capture: true })
    }
    // handlers only read refs and setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing])

  return {
    showPill: playing && !following && wordOut,
    resume: () => {
      follow(true)
      setWordOut(false)
    },
    back: () => {
      follow(true)
      setWordOut(false)
      reveal(reducedMotion() ? 'auto' : 'smooth')
    },
  }
}

const bubbleMs = 1000

/** A small time above a word, for hover on desktop and for a moment after a tap. */
export interface BubbleAnchor {
  ms: number
  left: number
  top: number
}

export function useWordBubble() {
  const [bubble, setBubble] = useState<BubbleAnchor | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(
    () => () => {
      clearTimeout(timer.current)
    },
    [],
  )
  return {
    bubble,
    hover: (anchor: BubbleAnchor | null) => {
      clearTimeout(timer.current)
      setBubble(anchor)
    },
    tap: (anchor: BubbleAnchor) => {
      clearTimeout(timer.current)
      setBubble(anchor)
      timer.current = setTimeout(() => {
        setBubble(null)
      }, bubbleMs)
    },
  }
}

export const bubbleLabel = (ms: number) => formatDuration(ms)
