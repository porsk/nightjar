import type { EntryLanguage } from '@nightjar/shared'

/** What the upload screen remembers about an unfinished upload, so it can offer to continue after a reload. */
export interface PendingUpload {
  uploadId: string
  name: string
  size: number
  language: EntryLanguage
  entryDate: string | undefined
  entryId: string | undefined
}

const prefix = 'nightjar.upload.'

const keyFor = (userId: string) => `${prefix}${userId}`

export function readPendingUpload(userId: string): PendingUpload | undefined {
  try {
    const raw = localStorage.getItem(keyFor(userId))
    if (!raw) return undefined
    const value = JSON.parse(raw) as Partial<PendingUpload>
    if (typeof value.uploadId !== 'string' || typeof value.name !== 'string') return undefined
    if (typeof value.size !== 'number' || typeof value.language !== 'string') return undefined
    return value as PendingUpload
  } catch {
    return undefined
  }
}

export function writePendingUpload(userId: string, record: PendingUpload) {
  try {
    localStorage.setItem(keyFor(userId), JSON.stringify(record))
  } catch {
    // without storage the upload still works, only the resume after a reload is missing
  }
}

export function clearPendingUpload(userId: string) {
  try {
    localStorage.removeItem(keyFor(userId))
  } catch {
    // nothing stored, nothing to clear
  }
}

/** Removes the records of every user, so nothing is left on a shared device after sign-out. */
export function clearPendingUploads() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(prefix)) localStorage.removeItem(key)
    }
  } catch {
    // nothing stored, nothing to clear
  }
}
