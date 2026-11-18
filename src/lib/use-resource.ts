import { useCallback, useEffect, useState } from 'react'
import { z } from 'zod'
import { api } from './api-client'

export const useResource = <T extends z.ZodType>(path: string, schema: T) => {
  const [data, setData] = useState<z.infer<T> | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((v) => v + 1), [])
  useEffect(() => {
    let active = true
    setError(null)
    api(path, schema)
      .then((value) => {
        if (active) setData(value)
      })
      .catch((reason: unknown) => {
        if (active)
          setError(reason instanceof Error ? reason : new Error('読み込みに失敗しました。'))
      })
    return () => {
      active = false
    }
  }, [path, schema, revision])
  return { data, error, refresh }
}
