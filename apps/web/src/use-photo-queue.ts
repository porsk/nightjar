import {
  maxPhotoBytes,
  maxPhotosPerEntry,
  photoSniffLength,
  sniffPhoto,
  type Photo,
} from '@nightjar/shared/photos'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState } from 'react'
import { deletePhoto, demoStatusQuery, entryPhotosQuery } from './api.ts'
import { usePhotoUploads, type PhotoRefusal } from './photo-uploads.tsx'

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

/** Why a file cannot be uploaded, from what its size and first bytes say. */
async function refusal(file: File): Promise<PhotoRefusal | null> {
  if (file.size > maxPhotoBytes) return 'tooLarge'
  const kind = sniffPhoto(new Uint8Array(await file.slice(0, photoSniffLength).arrayBuffer()))
  if (kind === null) return 'notPhoto'
  return kind === 'heic' ? 'heic' : null
}

/**
 * The photos of one entry and the uploads that belong to it. The uploads live in the app-wide queue, so they go on
 * when the user leaves and show here again when the user comes back. `ensureEntry` makes the entry first when it
 * doesn't exist yet and gives back its id.
 */
export function usePhotoQueue({
  entryId,
  ensureEntry,
}: {
  entryId: string | undefined
  ensureEntry: () => Promise<string>
}) {
  const uploads = usePhotoUploads()
  const queryClient = useQueryClient()
  const token = useId()
  const photos =
    useQuery({ ...entryPhotosQuery(entryId ?? ''), enabled: entryId !== undefined }).data ?? []
  const [limitNote, setLimitNote] = useState(false)
  const [removeFailed, setRemoveFailed] = useState(false)

  const { bind } = uploads
  useEffect(() => {
    if (entryId) bind(token, entryId)
  }, [bind, token, entryId])

  const mine = (owner: { token: string; entryId?: string | undefined }) =>
    owner.token === token || (entryId !== undefined && owner.entryId === entryId)
  const queue = uploads.items.filter(mine)
  const batch = [...new Set(queue.map((item) => item.token))].reduce(
    (sum, owner) => ({
      total: sum.total + (uploads.batches[owner]?.total ?? 0),
      done: sum.done + (uploads.batches[owner]?.done ?? 0),
    }),
    { total: 0, done: 0 },
  )

  const add = async (files: File[]) => {
    const scope = { token, entryId }
    const accepted: File[] = []
    for (const file of files) {
      const reason = await refusal(file)
      if (reason) uploads.say(scope, file.name, reason, file.size)
      else accepted.push(file)
    }
    const room = Math.max(0, maxPhotosPerEntry - photos.length - queue.length)
    const take = accepted.slice(0, room)
    if (take.length < accepted.length || room === 0) setLimitNote(true)
    if (take.length > 0) uploads.add(scope, ensureEntry, take)
  }

  const refresh = async (id: string) => {
    await Promise.all(
      ['timeline', 'search', 'journals'].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    )
    await queryClient.invalidateQueries({ queryKey: entryPhotosQuery(id).queryKey })
    void queryClient.invalidateQueries({ queryKey: demoStatusQuery.queryKey })
  }

  const remove = async (photoId: string) => {
    if (!entryId) return
    queryClient.setQueryData<Photo[]>(entryPhotosQuery(entryId).queryKey, (list) =>
      list?.filter((photo) => photo.id !== photoId),
    )
    setLimitNote(false)
    uploads.clearLimit([token, entryId])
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

  const limitedByServer = uploads.limited.some(
    (owner) => owner === token || (entryId !== undefined && owner === entryId),
  )
  return {
    photos,
    queue: queue.map(({ key, preview, state, progress }): QueuedPhoto => ({
      key,
      preview,
      state,
      progress,
    })),
    messages: uploads.messages.filter(mine).map(({ key, title, text }): PhotoMessage => ({
      key,
      title,
      text,
    })),
    removeFailed,
    dismissRemoveFailed: () => {
      setRemoveFailed(false)
    },
    dismiss: uploads.dismiss,
    /** Finished and total of the batch while uploads are waiting or running. */
    progress: queue.some((item) => item.state !== 'failed') ? batch : null,
    full: photos.length + queue.length >= maxPhotosPerEntry,
    showLimit: limitNote || limitedByServer || photos.length >= maxPhotosPerEntry,
    add,
    retry: uploads.retry,
    remove,
    /** Tells the app-wide queue which entry this view's uploads belong to. */
    bind: (id: string) => {
      bind(token, id)
    },
  }
}

export type PhotoQueue = ReturnType<typeof usePhotoQueue>
