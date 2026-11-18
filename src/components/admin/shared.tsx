import { useState, type ReactNode } from 'react'
import { useManagement } from '../app-shell'
import { Loading, Notice } from '../common'
import type { ManagementData } from '@/lib/contracts'

export const ManagementContent = ({
  children,
}: {
  children: (data: ManagementData) => ReactNode
}) => {
  const { data, error } = useManagement()
  if (error) return <Notice error>{error.message}</Notice>
  if (!data) return <Loading />
  return children(data)
}
export const useManagementAction = () => {
  const { refresh } = useManagement()
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const run = async (operation: () => Promise<unknown>, success = '保存しました。') => {
    setPending(true)
    setError('')
    setMessage('')
    try {
      await operation()
      setMessage(success)
      refresh()
      return true
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '処理に失敗しました。')
      return false
    } finally {
      setPending(false)
    }
  }
  return {
    pending,
    run,
    feedback: error ? <Notice error>{error}</Notice> : message ? <Notice>{message}</Notice> : null,
  }
}
