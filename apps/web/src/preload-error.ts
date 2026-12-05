/** Marks that the page reloaded for a failed chunk, so a chunk that stays missing cannot reload it again and again. */
const guardKey = 'nightjar.preloadReload'
const guardMs = 30_000

/**
 * A chunk of the app failed to load (typically after an update removed the old files while the tab was open):
 * reload once to get the new files. Answers whether it reloaded.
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
