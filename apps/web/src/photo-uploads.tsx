import type { Language } from '@nightjar/shared'
import type { Photo } from '@nightjar/shared/photos'
import { useQueryClient } from '@tanstack/react-query'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, demoStatusQuery, entryPhotosQuery, uploadPhoto } from './api.ts'
import { formatModelSize } from './format.ts'

export type PhotoRefusal = 'tooLarge' | 'tooManyPixels' | 'notPhoto' | 'heic' | 'demoLimit'

/** Who an upload or a message belongs to: the view that added it, and the entry once that is known. */
export interface UploadScope {
  token: string
  entryId?: string | undefined
}

export interface Upload {
  key: number
  token: string
  entryId: string | undefined
  file: File
  name: string
  preview: string
  state: 'waiting' | 'uploading' | 'failed'
  progress: number
  ensureEntry: () => Promise<string>
}

export interface UploadMessage {
  key: number
  token: string
  entryId: string | undefined
  title: string
  text: string
}

const serverRefusal = (error: unknown): PhotoRefusal | null => {
  if (!(error instanceof ApiError)) return null
  if (error.code === 'photo_too_large') return 'tooLarge'
  if (error.code === 'photo_too_many_pixels') return 'tooManyPixels'
  if (error.code === 'heic_not_supported') return 'heic'
  if (error.code === 'unsupported_photo') return 'notPhoto'
  if (error.code === 'demo_photo_limit') return 'demoLimit'
  return null
}

interface Batch {
  total: number
  done: number
}

interface Uploads {
  items: Upload[]
  messages: UploadMessage[]
  /** Tokens and entry ids whose entry answered "20 photos". */
  limited: string[]
  batches: Record<string, Batch>
  add: (scope: UploadScope, ensureEntry: () => Promise<string>, files: File[]) => void
  say: (scope: UploadScope, name: string, reason: PhotoRefusal, size: number) => void
  bind: (token: string, entryId: string) => void
  retry: (key: number) => void
  dismiss: (key: number) => void
  clearLimit: (owners: (string | undefined)[]) => void
}

const UploadsContext = createContext<Uploads | null>(null)

export function usePhotoUploads() {
  const uploads = useContext(UploadsContext)
  if (!uploads) throw new Error('photo uploads are used outside their provider')
  return uploads
}

/**
 * The photo upload queue of the whole app: one upload at a time, in the order picked, and it carries on whatever
 * page the user goes to. A reload or closing the tab while photos wait gets the browser's own prompt.
 */
export function PhotoUploadsProvider({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const [items, setItems] = useState<Upload[]>([])
  const [messages, setMessages] = useState<UploadMessage[]>([])
  const [limited, setLimited] = useState<string[]>([])
  const [batches, setBatches] = useState<Record<string, Batch>>({})
  const nextKey = useRef(1)
  const urls = useRef(new Set<string>())

  useEffect(() => {
    const open = urls.current
    return () => {
      for (const url of open) URL.revokeObjectURL(url)
    }
  }, [])

  const busy = items.some((item) => item.state !== 'failed')
  useEffect(() => {
    if (!busy) return undefined
    const onUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', onUnload)
    return () => {
      window.removeEventListener('beforeunload', onUnload)
    }
  }, [busy])

  const refresh = useCallback(
    async (id: string) => {
      await Promise.all(
        ['timeline', 'search', 'journals'].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      )
      void queryClient.invalidateQueries({ queryKey: demoStatusQuery.queryKey })
      await queryClient.invalidateQueries({ queryKey: entryPhotosQuery(id).queryKey })
    },
    [queryClient],
  )

  const patch = (key: number, change: Partial<Upload>) => {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...change } : item)))
  }

  const bind = useCallback((token: string, entryId: string) => {
    setItems((current) =>
      current.some((item) => item.token === token && item.entryId !== entryId)
        ? current.map((item) => (item.token === token ? { ...item, entryId } : item))
        : current,
    )
  }, [])

  const drop = (item: Upload) => {
    URL.revokeObjectURL(item.preview)
    urls.current.delete(item.preview)
    setItems((current) => current.filter((candidate) => candidate.key !== item.key))
  }

  const say = useCallback(
    (scope: UploadScope, name: string, reason: PhotoRefusal, size: number) => {
      const key = nextKey.current++
      setMessages((current) => [
        ...current,
        {
          key,
          token: scope.token,
          entryId: scope.entryId,
          title: t(`photos.errors.${reason}`, {
            name,
            size: formatModelSize(size, i18n.language as Language),
          }),
          text: t(`photos.errors.${reason}Text`),
        },
      ])
    },
    [t, i18n.language],
  )

  const upload = useEffectEvent(async (item: Upload) => {
    patch(item.key, { state: 'uploading', progress: 0 })
    try {
      const id = await item.ensureEntry()
      bind(item.token, id)
      const photo = await uploadPhoto(id, item.file, {
        onProgress: (fraction) => {
          patch(item.key, { progress: fraction })
        },
      })
      queryClient.setQueryData<Photo[]>(entryPhotosQuery(id).queryKey, (list) => [
        ...(list ?? []),
        photo,
      ])
      setBatches((current) => {
        const batch = current[item.token]
        return batch ? { ...current, [item.token]: { ...batch, done: batch.done + 1 } } : current
      })
      drop(item)
      void refresh(id)
    } catch (error) {
      const reason = serverRefusal(error)
      if (error instanceof ApiError && error.code === 'photo_limit') {
        setLimited((current) => [...current, item.token, ...(item.entryId ? [item.entryId] : [])])
        drop(item)
      } else if (reason) {
        say({ token: item.token, entryId: item.entryId }, item.name, reason, item.file.size)
        drop(item)
      } else {
        patch(item.key, { state: 'failed' })
      }
    }
  })

  const upNext = items.some((item) => item.state === 'uploading')
    ? undefined
    : items.find((item) => item.state === 'waiting')

  useEffect(() => {
    // starting an upload marks its tile as uploading, which is the point of this effect
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (upNext) void upload(upNext)
  }, [upNext])

  const add = useCallback(
    (scope: UploadScope, ensureEntry: () => Promise<string>, files: File[]) => {
      const added = files.map((file): Upload => {
        const preview = URL.createObjectURL(file)
        urls.current.add(preview)
        return {
          key: nextKey.current++,
          token: scope.token,
          entryId: scope.entryId,
          file,
          name: file.name,
          preview,
          state: 'waiting',
          progress: 0,
          ensureEntry,
        }
      })
      setBatches((current) => {
        const batch = current[scope.token]
        const running = batch !== undefined && batch.done < batch.total
        return {
          ...current,
          [scope.token]: {
            total: (running ? batch.total : 0) + added.length,
            done: running ? batch.done : 0,
          },
        }
      })
      setItems((current) => [...current, ...added])
    },
    [],
  )

  const value = useMemo<Uploads>(
    () => ({
      items,
      messages,
      limited,
      batches,
      add,
      say,
      bind,
      retry: (key) => {
        patch(key, { state: 'waiting', progress: 0 })
      },
      clearLimit: (owners) => {
        setLimited((current) => current.filter((owner) => !owners.includes(owner)))
      },
      dismiss: (key) => {
        setMessages((current) => current.filter((message) => message.key !== key))
      },
    }),
    [items, messages, limited, batches, add, say, bind],
  )

  return <UploadsContext.Provider value={value}>{children}</UploadsContext.Provider>
}
