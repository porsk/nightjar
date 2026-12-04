import type { Language } from '@nightjar/shared'
import {
  maxPhotoBytes,
  maxPhotosPerEntry,
  photoSniffLength,
  sniffPhoto,
  type Photo,
} from '@nightjar/shared/photos'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, deletePhoto, entryPhotosQuery, uploadPhoto } from './api.ts'
import { formatModelSize } from './format.ts'

export interface QueuedPhoto {
  key: number
  preview: string
  state: 'waiting' | 'uploading' | 'failed'
  progress: number
}

export interface PhotoMessage {
  key: number
  title: string
  text: string
}

interface Entry extends QueuedPhoto {
  file: File
  name: string
}

type Reason = 'tooLarge' | 'tooManyPixels' | 'notPhoto' | 'heic'

/** Why a file cannot be uploaded, from what its size and first bytes say. */
async function refusal(file: File): Promise<Reason | null> {
  if (file.size > maxPhotoBytes) return 'tooLarge'
  const kind = sniffPhoto(new Uint8Array(await file.slice(0, photoSniffLength).arrayBuffer()))
  if (kind === null) return 'notPhoto'
  return kind === 'heic' ? 'heic' : null
}

const serverRefusal = (error: unknown): Reason | null => {
  if (!(error instanceof ApiError)) return null
  if (error.code === 'photo_too_large') return 'tooLarge'
  if (error.code === 'photo_too_many_pixels') return 'tooManyPixels'
  if (error.code === 'heic_not_supported') return 'heic'
  if (error.code === 'unsupported_photo') return 'notPhoto'
  return null
}

/**
 * The photos of one entry and the upload queue behind them: one upload at a time, in the order picked.
 * `ensureEntry` makes the entry first when it doesn't exist yet and gives back its id.
 */
export function usePhotoQueue({
  entryId,
  ensureEntry,
}: {
  entryId: string | undefined
  ensureEntry: () => Promise<string>
}) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const photos =
    useQuery({ ...entryPhotosQuery(entryId ?? ''), enabled: entryId !== undefined }).data ?? []
  const [queue, setQueue] = useState<Entry[]>([])
  const [messages, setMessages] = useState<PhotoMessage[]>([])
  const [limitNote, setLimitNote] = useState(false)
  const [batch, setBatch] = useState({ total: 0, done: 0 })
  const [removeFailed, setRemoveFailed] = useState(false)
  const latest = useRef(queue)
  const waiters = useRef<((ok: boolean) => void)[]>([])
  const nextKey = useRef(1)
  const urls = useRef(new Set<string>())

  const settle = () => {
    if (latest.current.some((item) => item.state !== 'failed')) return
    const ok = !latest.current.some((item) => item.state === 'failed')
    for (const resolve of waiters.current.splice(0)) resolve(ok)
  }
  useEffect(() => {
    latest.current = queue
    settle()
  })

  useEffect(() => {
    const open = urls.current
    return () => {
      for (const url of open) URL.revokeObjectURL(url)
    }
  }, [])

  const refresh = async (id: string) => {
    await Promise.all(
      ['timeline', 'search', 'journals'].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    )
    await queryClient.invalidateQueries({ queryKey: entryPhotosQuery(id).queryKey })
  }

  const patch = (key: number, change: Partial<Entry>) => {
    setQueue((current) => current.map((item) => (item.key === key ? { ...item, ...change } : item)))
  }

  const drop = (item: Entry) => {
    URL.revokeObjectURL(item.preview)
    urls.current.delete(item.preview)
    setQueue((current) => current.filter((candidate) => candidate.key !== item.key))
  }

  const say = (name: string, reason: Reason, size: number) => {
    const key = nextKey.current++
    setMessages((current) => [
      ...current,
      {
        key,
        title: t(`photos.errors.${reason}`, {
          name,
          size: formatModelSize(size, i18n.language as Language),
        }),
        text: t(`photos.errors.${reason}Text`),
      },
    ])
  }

  const upload = useEffectEvent(async (item: Entry) => {
    patch(item.key, { state: 'uploading', progress: 0 })
    try {
      const id = await ensureEntry()
      const photo = await uploadPhoto(id, item.file, {
        onProgress: (fraction) => {
          patch(item.key, { progress: fraction })
        },
      })
      queryClient.setQueryData<Photo[]>(entryPhotosQuery(id).queryKey, (list) => [
        ...(list ?? []),
        photo,
      ])
      setBatch((current) => ({ ...current, done: current.done + 1 }))
      drop(item)
      void refresh(id)
    } catch (error) {
      const reason = serverRefusal(error)
      if (error instanceof ApiError && error.code === 'photo_limit') {
        setLimitNote(true)
        drop(item)
      } else if (reason) {
        say(item.name, reason, item.file.size)
        drop(item)
      } else {
        patch(item.key, { state: 'failed' })
      }
    }
  })

  const upNext = queue.some((item) => item.state === 'uploading')
    ? undefined
    : queue.find((item) => item.state === 'waiting')

  useEffect(() => {
    // starting an upload marks its tile as uploading, which is the point of this effect
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (upNext) void upload(upNext)
  }, [upNext])

  const add = async (files: File[]) => {
    const accepted: File[] = []
    for (const file of files) {
      const reason = await refusal(file)
      if (reason) say(file.name, reason, file.size)
      else accepted.push(file)
    }
    const room = Math.max(0, maxPhotosPerEntry - photos.length - queue.length)
    const take = accepted.slice(0, room)
    if (take.length < accepted.length || room === 0) setLimitNote(true)
    if (take.length === 0) return
    const added = take.map((file): Entry => {
      const preview = URL.createObjectURL(file)
      urls.current.add(preview)
      return {
        key: nextKey.current++,
        file,
        name: file.name,
        preview,
        state: 'waiting',
        progress: 0,
      }
    })
    setBatch((current) =>
      queue.length === 0
        ? { total: take.length, done: 0 }
        : { total: current.total + take.length, done: current.done },
    )
    setQueue((current) => [...current, ...added])
  }

  const remove = async (photoId: string) => {
    if (!entryId) return
    queryClient.setQueryData<Photo[]>(entryPhotosQuery(entryId).queryKey, (list) =>
      list?.filter((photo) => photo.id !== photoId),
    )
    setLimitNote(false)
    setRemoveFailed(false)
    try {
      await deletePhoto(photoId)
    } catch (error) {
      setRemoveFailed(true)
      throw error
    } finally {
      await refresh(entryId)
    }
  }

  return {
    photos,
    queue: queue.map(({ key, preview, state, progress }): QueuedPhoto => ({
      key,
      preview,
      state,
      progress,
    })),
    messages,
    removeFailed,
    dismissRemoveFailed: () => {
      setRemoveFailed(false)
    },
    /** Photos are waiting or uploading. A failed tile is not busy, it waits for "Try again". */
    busy: queue.some((item) => item.state !== 'failed'),
    /** Resolves when nothing waits or uploads any more: `true` when every photo went through, `false` when a tile failed. */
    whenIdle: () =>
      new Promise<boolean>((resolve) => {
        waiters.current.push(resolve)
        settle()
      }),
    dismiss: (key: number) => {
      setMessages((current) => current.filter((message) => message.key !== key))
    },
    /** Finished and total of the batch while uploads are waiting or running. */
    progress: queue.some((item) => item.state !== 'failed') ? batch : null,
    full: photos.length + queue.length >= maxPhotosPerEntry,
    showLimit: limitNote || photos.length >= maxPhotosPerEntry,
    add,
    retry: (key: number) => {
      patch(key, { state: 'waiting', progress: 0 })
    },
    remove,
  }
}

export type PhotoQueue = ReturnType<typeof usePhotoQueue>
