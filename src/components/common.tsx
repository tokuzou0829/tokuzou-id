import { useEffect, useState, type ReactNode } from 'react'
import { Check, Copy, Fingerprint, LoaderCircle, Moon, Sun } from 'lucide-react'
import { useHydrated } from '@/lib/use-hydrated'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'
import { Skeleton } from './ui/skeleton'

export const Brand = ({ compact = false }: { compact?: boolean }) => (
  <a
    href="/"
    className="inline-flex items-center gap-2 text-sm font-medium"
    aria-label="Tokuzou ID ホーム"
  >
    <Fingerprint size={21} strokeWidth={1.5} />
    {!compact && <span>tokuzou id</span>}
  </a>
)
export const ThemeToggle = () => {
  const hydrated = useHydrated()
  const [dark, setDark] = useState(false)
  useEffect(() => setDark(document.documentElement.classList.contains('dark')), [])
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label="配色を切り替える"
      disabled={!hydrated}
      onClick={() => {
        const next = !document.documentElement.classList.contains('dark')
        document.documentElement.classList.toggle('dark', next)
        localStorage.setItem('theme', next ? 'dark' : 'light')
        setDark(next)
      }}
    >
      {dark ? <Sun /> : <Moon />}
    </Button>
  )
}
export const Notice = ({
  children,
  error = false,
  className,
}: {
  children: ReactNode
  error?: boolean
  className?: string
}) => (
  <div
    role={error ? 'alert' : 'status'}
    className={cn('rounded-md bg-muted px-4 py-3 text-sm leading-relaxed', className)}
  >
    {children}
  </div>
)
export const Loading = () => (
  <div aria-label="読み込み中" className="grid gap-6">
    <Skeleton className="h-8 w-48" />
    <Skeleton className="h-48 w-full" />
  </div>
)
export const Empty = ({
  icon,
  title,
  children,
}: {
  icon: ReactNode
  title: string
  children?: ReactNode
}) => (
  <div className="flex flex-col items-center gap-5 px-6 py-14 text-center">
    <span className="text-muted-foreground">{icon}</span>
    <p className="text-sm">{title}</p>
    {children}
  </div>
)
export const PageHeader = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
    <h1 className="page-heading min-w-0">{title}</h1>
    {children}
  </div>
)
export const PendingIcon = () => <LoaderCircle className="size-4 animate-spin" />
export const CopyButton = ({ value, label = 'コピー' }: { value: string; label?: string }) => {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={label}
      onClick={() => {
        navigator.clipboard
          .writeText(value)
          .then(() => setCopied(true))
          .catch(() => setCopied(false))
      }}
    >
      {copied ? <Check /> : <Copy />}
      <span className="sr-only">{copied ? 'コピーしました' : label}</span>
    </Button>
  )
}
export const AuthFrame = ({ children }: { children: ReactNode }) => (
  <div className="min-h-svh">
    <header className="flex items-center justify-between px-6 py-6 sm:px-10">
      <Brand />
      <ThemeToggle />
    </header>
    <main className="mx-auto w-full max-w-sm px-6 pb-16 pt-12 sm:pt-20">{children}</main>
  </div>
)
export const date = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(value),
      )
    : '—'
