/**
 * The sample journal behind the README screenshots, plain data on purpose so it can seed demo accounts later.
 * Days are relative to the day the script runs, so look-backs and the calendar always have something to show.
 */

export type SampleDay =
  | { daysAgo: number }
  | { monthsAgo: number }
  | { yearsAgo: number; monthsAgo?: number; daysAgo?: number }

export interface SampleEntry {
  key: string
  day: SampleDay
  /** Local time of day, `HH:MM`. */
  time: string
  journal: 'Journal' | 'Work' | 'Kitchen'
  body: string
  mood?: 1 | 2 | 3 | 4 | 5
  favourite?: boolean
  /** A file in `photos/`, without the extension. */
  photo?: string
  /** An answer to a daily question, as the library words it. */
  question?: string
  voice?: { clip: 'en-sample.wav'; transcript: string }
}

export const sampleUser = {
  name: 'Maya',
  username: 'maya',
  password: 'sample journal password',
}

export const sampleJournals = [
  { name: 'Work', emoji: '💼' },
  { name: 'Kitchen', emoji: '🍳' },
] as const

/** The sentence spoken in `e2e/fixtures/en-sample.wav`. */
export const sampleVoiceTranscript =
  'Swirl the two dry powders together and then, with clean wet hands, squeeze them into a ball.'

export const sampleEntries: SampleEntry[] = [
  {
    key: 'balcony',
    day: { daysAgo: 0 },
    time: '07:50',
    journal: 'Journal',
    mood: 4,
    body: 'Coffee on the balcony before anyone woke up. Cold hands, warm mug, a blackbird going off somewhere below. I am trying to start every day like this, ten quiet minutes before the noise begins.',
  },
  {
    key: 'salt-dough',
    day: { daysAgo: 1 },
    time: '20:40',
    journal: 'Kitchen',
    mood: 5,
    favourite: true,
    body: 'Salt dough stars with the kids for the window. Flour everywhere, one star eaten by mistake, and Lili insisted on painting hers purple.',
    voice: { clip: 'en-sample.wav', transcript: sampleVoiceTranscript },
  },
  {
    key: 'release',
    day: { daysAgo: 2 },
    time: '17:55',
    journal: 'Work',
    mood: 5,
    body: 'We shipped the new onboarding flow today, two days early. Nobody paged me and the dashboards stayed boring, which is the best kind of release.\n\n- Thanked the whole team in the channel\n- Closed eleven tickets\n- Left on time for once',
  },
  {
    key: 'rainy-day',
    day: { daysAgo: 3 },
    time: '16:20',
    journal: 'Journal',
    mood: 3,
    photo: 'rain',
    body: 'Rain all day. Tea by the window, radio on low.',
  },
  {
    key: 'treasure-island',
    day: { daysAgo: 5 },
    time: '21:30',
    journal: 'Journal',
    mood: 4,
    body: 'Finished the last chapter of Treasure Island out loud. Dani wanted to know if Long John Silver really got away. I said that is the best part, nobody knows.',
  },
  {
    key: 'sourdough',
    day: { daysAgo: 8 },
    time: '19:10',
    journal: 'Kitchen',
    mood: 5,
    favourite: true,
    photo: 'bread',
    body: 'Fourth sourdough, and the first proper open crumb.',
  },
  {
    key: 'planning',
    day: { daysAgo: 10 },
    time: '18:15',
    journal: 'Work',
    mood: 2,
    body: 'Long planning day. Too many priorities and not enough hours, and I could feel myself getting short with people. Writing it down so I remember to say no a bit sooner next time.',
  },
  {
    key: 'notice',
    day: { daysAgo: 12 },
    time: '22:00',
    journal: 'Journal',
    mood: 4,
    question: 'What did you notice today that you usually walk past?',
    body: 'The old mosaic above the pharmacy door. Five years of going in and out and I never looked up. Tiny blue and gold tiles, and a few missing, like gaps in a smile.',
  },
  {
    key: 'friends',
    day: { daysAgo: 14 },
    time: '23:10',
    journal: 'Journal',
    mood: 5,
    body: "Dinner at Nora and Peter's. We talked until the candles gave out and nobody checked a phone once. I walked home the long way just to hold on to the feeling.",
  },
  {
    key: 'coast-evening',
    day: { daysAgo: 22 },
    time: '17:45',
    journal: 'Journal',
    mood: 5,
    favourite: true,
    photo: 'coast',
    body: 'Sunset from the path above the beach.',
  },
  {
    key: 'coast-morning',
    day: { daysAgo: 23 },
    time: '09:20',
    journal: 'Journal',
    mood: 4,
    body: 'Slow breakfast, then a long walk on the wet sand with shoes in hand. Found a perfect flat stone and gave it to Lili, who has already named it Gary.',
  },
  {
    key: 'bad-night',
    day: { daysAgo: 27 },
    time: '06:30',
    journal: 'Journal',
    mood: 1,
    body: 'Hardly slept. Mind running through the same three things all night. Going to be gentle with myself today: short walk, simple food, early bed.',
  },
  {
    key: 'walk-month-ago',
    day: { monthsAgo: 1 },
    time: '08:05',
    journal: 'Journal',
    mood: 4,
    favourite: true,
    photo: 'forest',
    body: 'Took the long way through the park today.',
  },
  {
    key: 'new-recipe',
    day: { daysAgo: 33 },
    time: '20:20',
    journal: 'Kitchen',
    mood: 4,
    body: 'Tried a lentil and roasted squash soup from a new cookbook. Too much cumin, but the kids had seconds. I will halve the cumin next time.',
  },
  {
    key: 'first-snow',
    day: { yearsAgo: 1 },
    time: '07:30',
    journal: 'Journal',
    mood: 4,
    body: 'First snow of the year. Lili pressed her nose against the glass for ten whole minutes. We were late for school and I did not mind at all.',
  },
  {
    key: 'back-to-work',
    day: { yearsAgo: 1, monthsAgo: 3 },
    time: '18:00',
    journal: 'Work',
    mood: 3,
    body: 'First week back after the summer. Inbox full, head still at the lake. Made a short list of three things that matter this quarter and ignored the rest.',
  },
  {
    key: 'last-warm-day',
    day: { yearsAgo: 1, monthsAgo: 3, daysAgo: 2 },
    time: '19:30',
    journal: 'Journal',
    mood: 5,
    body: 'Dinner outside, still in T-shirts in the middle of September. We stayed out until the mosquitoes won.',
  },
]
