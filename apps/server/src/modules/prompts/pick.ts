import { createHash } from 'node:crypto'

/** Where a ref sits in a user's fixed cycle: by hash of user and ref, then by ref. */
const place = (userId: string, ref: string) => ({
  hash: createHash('sha256').update(`${userId}:${ref}`).digest('hex'),
  ref,
})

type Place = ReturnType<typeof place>

const compare = (a: Place, b: Place) => {
  if (a.hash !== b.hash) return a.hash < b.hash ? -1 : 1
  if (a.ref === b.ref) return 0
  return a.ref < b.ref ? -1 : 1
}

/**
 * The ref that follows `lastRef` in the user's cycle through `pool`, wrapping round. A `lastRef` that is not in the
 * pool still has a place, so the question after it is the next one in the cycle. With no `lastRef`, the first.
 */
export function nextPromptRef(userId: string, pool: string[], lastRef: string | null): string {
  const cycle = pool.map((ref) => place(userId, ref)).sort(compare)
  const first = cycle[0]
  if (!first) throw new Error('the question pool is empty')
  if (lastRef === null) return first.ref
  const last = place(userId, lastRef)
  return (cycle.find((candidate) => compare(candidate, last) > 0) ?? first).ref
}
