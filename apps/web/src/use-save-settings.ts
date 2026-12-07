import type { Me } from '@nightjar/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ApiError, meQuery, updateSettings } from './api.ts'

export type SettingsFailure = 'settings.saveFailed' | 'error.invalid_time_zone'

/** Saves a settings change at once, shows it right away and puts the old value back when the save fails. */
export function useSaveSettings(me: Me) {
  const queryClient = useQueryClient()
  const [failure, setFailure] = useState<SettingsFailure>()

  const save = useMutation({
    mutationFn: updateSettings,
    onMutate: (patch) => {
      setFailure(undefined)
      const previous = queryClient.getQueryData(meQuery.queryKey)
      queryClient.setQueryData(meQuery.queryKey, { ...me, ...patch })
      return { previous }
    },
    onError: (error, _patch, context) => {
      queryClient.setQueryData(meQuery.queryKey, context?.previous)
      setFailure(
        error instanceof ApiError && error.code === 'invalid_time_zone'
          ? 'error.invalid_time_zone'
          : 'settings.saveFailed',
      )
    },
    onSuccess: (saved, patch) => {
      queryClient.setQueryData(meQuery.queryKey, saved)
      if ('dailyPrompt' in patch || 'promptSource' in patch || 'uiLanguage' in patch) {
        void queryClient.invalidateQueries({ queryKey: ['prompt'] })
      }
    },
  })

  return { save, failure }
}
