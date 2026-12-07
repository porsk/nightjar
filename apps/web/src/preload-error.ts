/** Marks that the page reloaded for a failed chunk, so a chunk that stays missing cannot reload it again and again. */
const guardKey = 'nightjar.preloadReload'
const guardMs = 30_000

/** The file a failed load was about, from the error's message. */
const chunkUrlOf = (error: unknown) =>
  /\/assets\/[\w.-]+\.(?:js|css)/.exec(error instanceof Error ? error.message : '')?.[0]

/**
 * A chunk that failed to load is "gone" when the server no longer has the file, which is what an update does to
 * the old ones while a tab is still open. A load that was only cut short (the page is being left, a bad moment on
 * the network) is not.
 */
export async function chunkIsGone(error: unknown, ask: typeof fetch = fetch) {
  const url = chunkUrlOf(error)
  if (!url) return false
  try {
    return (await ask(url, { cache: 'no-store' })).status === 404
  } catch {
    return false
  }
}

/**
 * Reloads the page to get the new files, once in a while. Answers whether it reloaded.
 */
export function reloadOnceOnPreloadError(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  reload: () => void,
  now = Date.now(),
) {
  try {
    const last = Number(storage.getItem(guardKey) ?? 0)
    if (now - last < guardMs) return false
    storage.setItem(guardKey, String(now))
  } catch {
    return false
  }
  reload()
  return true
}
