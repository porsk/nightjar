import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readdir, rename, rm, stat, statfs } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

export const recordingKey = (userId: string, recordingId: string, extension: string) =>
  `media/${userId}/recordings/${recordingId}.${extension}`

export const uploadFolderKey = (userId: string, uploadId: string) =>
  `media/${userId}/uploads/${uploadId}`

export const uploadPartKey = (userId: string, uploadId: string, n: number) =>
  `${uploadFolderKey(userId, uploadId)}/${String(n)}`

export const photoKey = (userId: string, photoId: string) => `media/${userId}/photos/${photoId}.jpg`

export const photoThumbKey = (userId: string, photoId: string) =>
  `media/${userId}/photos/${photoId}.thumb.webp`

export const modelKey = (modelId: string) => `models/${modelId}`

/** Files live under the data folder and are only reached through keys like `media/<user>/recordings/<id>.webm`. */
export function createStorage(dataDir: string) {
  const root = resolve(dataDir)

  const locate = (key: string) => {
    const location = resolve(root, key)
    const fromRoot = relative(root, location)
    if (fromRoot === '' || fromRoot.startsWith('..') || isAbsolute(fromRoot)) {
      throw new Error('storage key points outside the data folder')
    }
    return location
  }

  return {
    /** Deletes the file behind a key. A file that is already gone is fine. */
    remove: async (key: string) => {
      await rm(locate(key), { force: true })
    },

    /** A path for work in progress, inside the data folder so it can be moved into place afterwards. */
    tempFile: async (extension: string, prefix = '') => {
      const folder = join(root, 'tmp')
      await mkdir(folder, { recursive: true })
      const path = join(folder, `${prefix}${randomUUID()}.${extension}`)
      return { path, remove: () => rm(path, { force: true }) }
    },

    /** Deletes the temp files whose names start with the prefix, like what a crashed remux left behind. */
    removeTempWithPrefix: async (prefix: string) => {
      const folder = join(root, 'tmp')
      let names: string[] = []
      try {
        names = await readdir(folder)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      await Promise.all(
        names
          .filter((name) => name.startsWith(prefix))
          .map((name) => rm(join(folder, name), { force: true })),
      )
    },

    /** An empty folder for work in progress that makes several files. */
    tempFolder: async () => {
      const path = join(root, 'tmp', randomUUID())
      await mkdir(path, { recursive: true })
      return { path, remove: () => rm(path, { recursive: true, force: true }) }
    },

    /** Moves a finished temp file to its key. */
    adopt: async (tempPath: string, key: string) => {
      const target = locate(key)
      await mkdir(dirname(target), { recursive: true })
      await rename(tempPath, target)
    },

    /** Copies a file from anywhere on disk to its key and leaves the original alone. */
    copyIn: async (sourcePath: string, key: string) => {
      const target = locate(key)
      await mkdir(dirname(target), { recursive: true })
      await copyFile(sourcePath, target)
    },

    size: async (key: string) => {
      try {
        return (await stat(locate(key))).size
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
        throw error
      }
    },

    /** Reads bytes `start` to `end` (both included), or the whole file. */
    read: (key: string, range?: { start: number; end: number }) =>
      createReadStream(locate(key), range),

    /** Bytes the data folder's disk has left for this process. */
    freeBytes: async () => {
      await mkdir(root, { recursive: true })
      const { bavail, bsize } = await statfs(root)
      return bavail * bsize
    },

    /** For programs that need a real path, like ffmpeg. */
    localPath: locate,

    /** Deletes a folder with everything in it. A folder that is already gone is fine. */
    removeFolder: async (key: string) => {
      await rm(locate(key), { recursive: true, force: true })
    },

    /** Names of the folders directly inside a folder. A folder that does not exist has none. */
    folders: async (key: string) => {
      try {
        const found = await readdir(locate(key), { withFileTypes: true })
        return found.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
      }
    },

    /** Names of the files directly inside a folder. A folder that does not exist has none. */
    files: async (key: string) => {
      try {
        const found = await readdir(locate(key), { withFileTypes: true })
        return found.filter((entry) => entry.isFile()).map((entry) => entry.name)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
      }
    },

    makeFolder: async (key: string) => {
      await mkdir(locate(key), { recursive: true })
    },
  }
}

export type Storage = ReturnType<typeof createStorage>
