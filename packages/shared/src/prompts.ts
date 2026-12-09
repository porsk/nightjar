import './zod-config.ts'
import { z } from 'zod'
import { entryDateSchema, promptTextSchema, type Language } from './index.ts'

export {
  promptMaxLength,
  promptSourceSchema,
  promptTextSchema,
  type PromptSource,
} from './index.ts'

export const promptThemes = ['today', 'you', 'people', 'lookingBack', 'ahead'] as const
export type PromptTheme = (typeof promptThemes)[number]

export interface LibraryPrompt {
  id: string
  text: string
}

export interface LibraryTheme {
  theme: PromptTheme
  items: LibraryPrompt[]
}

/** The built-in questions, one list per language. Ids never change once shipped. */
export const promptLibrary: Record<Language, LibraryTheme[]> = {
  hu: [
    {
      theme: 'today',
      items: [
        { id: 'hu-01', text: 'Mi lepett meg ma?' },
        { id: 'hu-02', text: 'Mi volt ma a legjobb öt perc?' },
        { id: 'hu-03', text: 'Mi ment ma nehezebben, mint gondoltad?' },
        { id: 'hu-04', text: 'Kivel beszélgettél ma szívesen?' },
        { id: 'hu-05', text: 'Mi szívta el ma az energiádat, és mi adott vissza belőle?' },
        { id: 'hu-06', text: 'Milyen hang, illat vagy íz maradt meg benned a mai napból?' },
        { id: 'hu-07', text: 'Mit tanultál ma, akár csak egy apróságot?' },
        { id: 'hu-08', text: 'Min nevettél ma?' },
        { id: 'hu-09', text: 'Ha két mondatban kellene elmesélned a mai napot, mi lenne az?' },
        { id: 'hu-10', text: 'Mi az, amit ma észrevettél, pedig máskor elmész mellette?' },
      ],
    },
    {
      theme: 'you',
      items: [
        { id: 'hu-11', text: 'Mi foglalkoztat mostanában a legtöbbet?' },
        { id: 'hu-12', text: 'Mi esne most igazán jól?' },
        { id: 'hu-13', text: 'Mit halogatsz mostanában? Mi lenne az első, egészen kicsi lépés?' },
        { id: 'hu-14', text: 'Mire vagy mostanában csendben büszke?' },
        { id: 'hu-15', text: 'Miben változott meg a véleményed az utóbbi időben?' },
        { id: 'hu-16', text: 'Miből kérnél több a héten, és miből kevesebbet?' },
        { id: 'hu-17', text: 'Mitől lenne a holnapod egy kicsit jobb?' },
        { id: 'hu-18', text: 'Mit mondanál a tíz évvel fiatalabb önmagadnak?' },
      ],
    },
    {
      theme: 'people',
      items: [
        { id: 'hu-19', text: 'Kinek tartozol egy köszönömmel?' },
        { id: 'hu-20', text: 'Kire gondoltál ma, és miért?' },
        { id: 'hu-21', text: 'Melyik beszélgetés jár még mindig a fejedben?' },
        { id: 'hu-22', text: 'Ki tette könnyebbé a hetedet?' },
      ],
    },
    {
      theme: 'lookingBack',
      items: [
        { id: 'hu-23', text: 'Melyik gyerekkori emléked jutott eszedbe mostanában?' },
        { id: 'hu-24', text: 'Mi volt a hét legszebb pillanata? És a legnehezebb?' },
        { id: 'hu-25', text: 'Hová mennél vissza szívesen, és miért?' },
        { id: 'hu-26', text: 'Mi volt egy éve nagyon fontos, ami ma már nem az?' },
      ],
    },
    {
      theme: 'ahead',
      items: [
        { id: 'hu-27', text: 'Minek örülsz előre a következő hetekben?' },
        { id: 'hu-28', text: 'Mi az a kis dolog, amit holnap megtehetsz magadért?' },
        { id: 'hu-29', text: 'Ha jól alakulna a következő év, milyen lenne?' },
        { id: 'hu-30', text: 'Mit csinálnál egy teljesen szabad napon, terv nélkül?' },
      ],
    },
  ],
  en: [
    {
      theme: 'today',
      items: [
        { id: 'en-01', text: 'What surprised you today?' },
        { id: 'en-02', text: 'What was the best five minutes of your day?' },
        { id: 'en-03', text: 'What took more out of you than you expected?' },
        { id: 'en-04', text: 'Who did you enjoy talking to today?' },
        { id: 'en-05', text: "What's one small thing that went right?" },
        { id: 'en-06', text: 'What drained you today, and what filled you back up?' },
        { id: 'en-07', text: 'What would you tell a friend about today, in two sentences?' },
        { id: 'en-08', text: 'What did you notice today that you usually walk past?' },
        { id: 'en-09', text: 'What made you laugh today?' },
        { id: 'en-10', text: 'What are you grateful for right now?' },
      ],
    },
    {
      theme: 'you',
      items: [
        { id: 'en-11', text: 'How are you, really?' },
        { id: 'en-12', text: "What's on your mind when you're not paying attention?" },
        { id: 'en-13', text: "What are you putting off, and what's the first tiny step?" },
        { id: 'en-14', text: 'What are you quietly proud of lately?' },
        { id: 'en-15', text: "What's something you've changed your mind about?" },
        { id: 'en-16', text: 'What do you need more of this week? Less of?' },
        { id: 'en-17', text: 'What would make tomorrow ten percent better?' },
        { id: 'en-18', text: 'What would you tell yourself from a year ago?' },
      ],
    },
    {
      theme: 'people',
      items: [
        { id: 'en-19', text: 'Who do you owe a thank-you?' },
        { id: 'en-20', text: "Who's been on your mind, and why?" },
        { id: 'en-21', text: 'What conversation is still echoing in your head?' },
        { id: 'en-22', text: 'Who made your week a little easier?' },
      ],
    },
    {
      theme: 'lookingBack',
      items: [
        { id: 'en-23', text: 'What childhood memory came back to you lately?' },
        { id: 'en-24', text: 'What was the high point of this week? The low point?' },
        { id: 'en-25', text: 'Where would you love to go back to, and why?' },
        { id: 'en-26', text: "What mattered a lot a year ago that doesn't now?" },
      ],
    },
    {
      theme: 'ahead',
      items: [
        { id: 'en-27', text: 'What are you looking forward to?' },
        { id: 'en-28', text: "What's one kind thing you can do for yourself tomorrow?" },
        { id: 'en-29', text: 'If next year went well, what would it look like?' },
        { id: 'en-30', text: 'How would you spend a free day with no plans?' },
      ],
    },
  ],
}

export const ownPromptSchema = z.object({
  id: z.string(),
  text: z.string(),
  createdAt: z.string(),
})
export type OwnPrompt = z.infer<typeof ownPromptSchema>

export const ownPromptsResponseSchema = z.object({ prompts: z.array(ownPromptSchema) })
export type OwnPromptsResponse = z.infer<typeof ownPromptsResponseSchema>

export const savePromptSchema = z.strictObject({ text: promptTextSchema })
export type SavePrompt = z.infer<typeof savePromptSchema>

export const dailyPromptSchema = z.object({ text: z.string().nullable() })
export type DailyPrompt = z.infer<typeof dailyPromptSchema>

export const promptDaySchema = z.strictObject({ date: entryDateSchema })
export type PromptDay = z.infer<typeof promptDaySchema>
