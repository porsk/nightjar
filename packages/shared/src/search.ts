import './zod-config.ts'
import { z } from 'zod'
import { entryFilterFields } from './index.ts'

export const searchMinLength = 2
export const searchMaxResults = 50
export const searchDebounceMs = 300

export const searchSourceSchema = z.enum(['text', 'transcript'])
export type SearchSource = z.infer<typeof searchSourceSchema>

export const searchResultSchema = z.object({
  entryId: z.string(),
  entryDate: z.string(),
  createdAt: z.string(),
  journalId: z.string(),
  isFavourite: z.boolean(),
  photoCount: z.number().int().nonnegative(),
  firstPhotoId: z.string().nullable(),
  source: searchSourceSchema,
  /** Escaped HTML in which only `<mark>` tags are markup. */
  snippet: z.string(),
})
export type SearchResult = z.infer<typeof searchResultSchema>

export const searchResponseSchema = z.object({
  total: z.number().int().nonnegative(),
  results: z.array(searchResultSchema).max(searchMaxResults),
})
export type SearchResponse = z.infer<typeof searchResponseSchema>

/** The words go in a body, so they never show up in a URL or an access log. */
export const searchBodySchema = z.strictObject({
  q: z.string().max(200),
  journalId: z.string().optional(),
  ...entryFilterFields,
})
export type SearchBody = z.infer<typeof searchBodySchema>
