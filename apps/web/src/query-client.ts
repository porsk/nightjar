import { QueryClient } from '@tanstack/react-query'

/** Queries that set their own `staleTime` keep it. The rest count as fresh for a minute. */
export const createQueryClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, networkMode: 'always', staleTime: 60_000 } },
  })
