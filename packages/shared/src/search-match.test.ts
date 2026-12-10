import { describe, expect, it } from 'vitest'
import { findMatches } from './search-match.ts'

const marked = (text: string, query: string) =>
  findMatches(text, query).map(({ start, end }) => text.slice(start, end))

describe('031-search-highlight: findMatches', () => {
  it('AC-11: finds a stem inside suffixed forms, as spec 005 AC-1 does', () => {
    expect(marked('költözésről', 'költöz')).toEqual(['költöz'])
    expect(marked('költözéshez és költözés', 'költözés')).toEqual(['költözés', 'költözés'])
  })

  it('AC-11: ignores case and accents in the query and the text, as spec 005 AC-2 does', () => {
    expect(marked('Költözés és Napló', 'koltozes')).toEqual(['Költözés'])
    expect(marked('Költözés és Napló', 'KOLTOZES')).toEqual(['Költözés'])
    expect(marked('Költözés és Napló', 'naplo')).toEqual(['Napló'])
  })

  it('AC-11: finds the middle of a word, as spec 005 AC-14 does', () => {
    const text = 'Hello, ez egy első bejegyzés. Születésnap'
    expect(marked(text, 'jegy')).toEqual(['jegy'])
    expect(marked(text, 'beje')).toEqual(['beje'])
    expect(marked(text, 'egyz')).toEqual(['egyz'])
    expect(marked(text, 'nap')).toEqual(['nap'])
  })

  it('AC-11: marks every repeat and shows accents as written, as spec 005 AC-15 does', () => {
    const text = 'Hello, ez egy első bejegyzés.'
    expect(marked(text, 'egy')).toEqual(['egy', 'egy'])
    expect(marked(text, 'elso')).toEqual(['első'])
  })

  it('AC-4: marks each word of a query in any order, as spec 005 AC-16 does', () => {
    const text = 'Elmentem sétálni, aztán költözni kezdtem a városban.'
    expect(marked(text, 'varos koltoz')).toEqual(['költöz', 'város'])
    expect(marked(text, '"varos" sétál')).toEqual(['sétál', 'város'])
  })

  it('AC-11: merges overlapping ranges', () => {
    expect(findMatches('abcdef', 'abcd cdef')).toEqual([{ start: 0, end: 6 }])
    expect(findMatches('aaaa', 'aaa')).toEqual([{ start: 0, end: 4 }])
  })

  it('AC-11: ignores words shorter than the search minimum and empty queries', () => {
    expect(findMatches('a b ab', 'a')).toEqual([])
    expect(findMatches('a b ab', '   ')).toEqual([])
    expect(marked('a b ab', 'a ab')).toEqual(['ab'])
  })

  it('AC-11: keeps the ranges right when the folded text is longer or shorter', () => {
    expect(marked('İstanbul İ', 'istan')).toEqual(['İstan'])
    expect(marked('ős̋', 'os')).toEqual(['ős̋'])
  })

  it('AC-11: handles characters outside the basic plane', () => {
    expect(marked('😀 költöz 😀', 'koltoz')).toEqual(['költöz'])
  })

  it('AC-11: folds the letters the server folds but NFD keeps whole', () => {
    expect(marked('Hauptstraße 5', 'strasse')).toEqual(['straße'])
    expect(marked('Łódź, Dvořák, Đorđe, Ærø, Œuvre', 'lodz')).toEqual(['Łódź'])
    expect(marked('Ærø Œuvre', 'aero oeuvre')).toEqual(['Ærø', 'Œuvre'])
    expect(marked('Đorđe', 'dord')).toEqual(['Đorđ'])
  })

  it('AC-11: stays right on a long text with a frequent query', () => {
    const text = 'ab '.repeat(20000)
    const ranges = findMatches(text, 'ab')
    expect(ranges).toHaveLength(20000)
    expect(ranges[19999]).toEqual({ start: 59997, end: 59999 })
  })
})
