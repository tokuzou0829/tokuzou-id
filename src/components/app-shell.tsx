import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, Outlet, useLocation } from '@tanstack/react-router'
import {
  Activity,
  Blocks,
  ChevronDown,
  Compass,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MailPlus,
  Menu,
  Settings2,
  UserRound,
  Users,
  X,
} from 'lucide-react'
import { ApiError } from '@/lib/api-client'
import { ManagementSchema, ViewerSchema, type Viewer } from '@/lib/contracts'
import { authClient } from '@/lib/auth-client'
import { useResource } from '@/lib/use-resource'
import { Brand, Loading, Notice, ThemeToggle } from './common'
import { Button } from './ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { ResourceIcon } from './resource-icon'
import { cn } from '@/lib/utils'
import { getApplicationCapabilities } from '@/lib/permissions'

const ViewerContext = createContext<(Viewer & { refresh: () => void }) | null>(null)
const ManagementContext = createContext<ReturnType<
  typeof useResource<typeof ManagementSchema>
> | null>(null)
export const useViewer = () => {
  const value = useContext(ViewerContext)
  if (!value) throw new Error('Viewer provider is missing')
  return value
}
export const useManagement = () => {
  const value = useContext(ManagementContext)
  if (!value) throw new Error('Management provider is missing')
  return value
}
const ManagementProvider = ({ children }: { children: ReactNode }) => {
  const value = useResource('/admin/overview', ManagementSchema)
  return <ManagementContext.Provider value={value}>{children}</ManagementContext.Provider>
}
const navigation = [
  { to: '/dashboard', label: '概要', icon: LayoutDashboard, access: 'always' },
  { to: '/discover', label: 'みつける', icon: Compass, access: 'always' },
  { to: '/users', label: 'ユーザー', icon: Users, access: 'users:read' },
  { to: '/applications', label: 'アプリケーション', icon: Blocks, access: 'applications' },
  { to: '/invitations', label: '招待', icon: MailPlus, access: 'invitations:manage' },
  { to: '/roles', label: 'ロール', icon: KeyRound, access: 'admin' },
  { to: '/activity', label: 'アクティビティ', icon: Activity, access: 'activity:read' },
  { to: '/settings', label: '設定', icon: Settings2, access: 'settings:manage' },
  { to: '/account', label: 'アカウント', icon: UserRound, access: 'always' },
] as const

export const AppShell = () => {
  const viewer = useResource('/me', ViewerSchema)
  const [open, setOpen] = useState(false)
  const sidebarRef = useRef<HTMLElement>(null)
  const menuRef = useRef<HTMLButtonElement>(null)
  const location = useLocation()
  useEffect(() => {
    setOpen(false)
  }, [location.pathname])
  useEffect(() => {
    if (!open || !sidebarRef.current) return
    const sidebar = sidebarRef.current
    sidebar.querySelector<HTMLAnchorElement>('nav a')?.focus()
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        return
      }
      if (event.key !== 'Tab') return
      const items = [...sidebar.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')]
      if (event.shiftKey && document.activeElement === items[0]) {
        event.preventDefault()
        items.at(-1)?.focus()
      } else if (!event.shiftKey && document.activeElement === items.at(-1)) {
        event.preventDefault()
        items[0]?.focus()
      }
    }
    sidebar.addEventListener('keydown', keydown)
    return () => {
      sidebar.removeEventListener('keydown', keydown)
      menuRef.current?.focus()
    }
  }, [open])
  useEffect(() => {
    if (viewer.error instanceof ApiError && viewer.error.status === 401)
      window.location.replace('/sign-in')
    if (viewer.data?.session.assurance === 'setup') window.location.replace('/enroll')
  }, [viewer.data, viewer.error])
  if (!viewer.data || !['passkey', 'email-otp'].includes(viewer.data.session.assurance))
    return (
      <main className="mx-auto max-w-5xl p-8">
        <Brand />
        <div className="mt-12">
          {viewer.error ? (
            <Notice error>
              {viewer.error.message}
              <a href="/sign-in" className="ml-3 underline">
                ログイン
              </a>
            </Notice>
          ) : (
            <Loading />
          )}
        </div>
      </main>
    )
  const current = viewer.data
  const administrator =
    current.session.assurance === 'passkey' && current.user.roleIds.includes('admin')
  const allowed = (access: string) =>
    access === 'always' ||
    administrator ||
    current.permissions.some((permission) => permission === access) ||
    (access === 'applications' && getApplicationCapabilities(current.permissions).access) ||
    (access === 'users:read' && current.permissions.includes('users:write'))
  const links = navigation.filter((entry) => allowed(entry.access))
  const content = (
    <>
      <div
        className={cn('fixed inset-0 z-40 bg-black/20 lg:hidden', !open && 'hidden')}
        onClick={() => setOpen(false)}
      />
      <aside
        ref={sidebarRef}
        role={open ? 'dialog' : undefined}
        aria-modal={open || undefined}
        aria-label="ナビゲーション"
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex w-56 flex-col bg-(--sidebar) p-5 transition-transform lg:translate-x-0',
          !open && 'invisible -translate-x-full lg:visible',
        )}
      >
        <div className="flex items-center justify-between py-2">
          <Brand />
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label="メニューを閉じる"
            onClick={() => setOpen(false)}
          >
            <X />
          </Button>
        </div>
        <nav className="mt-10 grid gap-1" aria-label="メインナビゲーション">
          {links.map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className={cn(
                'flex h-10 items-center gap-3 rounded-md px-3 text-sm',
                location.pathname === to || location.pathname.startsWith(`${to}/`)
                  ? 'bg-secondary font-medium'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <Icon size={17} strokeWidth={1.5} />
              {label}
            </Link>
          ))}
        </nav>
      </aside>
      <div className="lg:pl-56" inert={open}>
        <header className="flex h-18 items-center justify-between gap-3 px-6 sm:px-10">
          <Button
            ref={menuRef}
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label="メニューを開く"
            onClick={() => setOpen(true)}
          >
            <Menu />
          </Button>
          <div className="ml-auto flex items-center gap-3">
            <ThemeToggle />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="gap-2">
                  <ResourceIcon src={current.user.image} className="size-7 text-xs">
                    {current.user.name.slice(0, 1)}
                  </ResourceIcon>
                  <span className="max-w-36 truncate text-xs">{current.user.name}</span>
                  <ChevronDown className="size-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <a href="/account">
                    <UserRound />
                    アカウント
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    authClient
                      .signOut()
                      .then(() => window.location.assign('/sign-in'))
                      .catch(() => window.location.reload())
                  }}
                >
                  <LogOut />
                  ログアウト
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main id="main-content" className="mx-auto max-w-6xl px-6 py-8 sm:px-10">
          {links.some(
            (entry) =>
              entry.to === location.pathname || location.pathname.startsWith(`${entry.to}/`),
          ) ? (
            <Outlet />
          ) : (
            <Notice error>
              {current.session.assurance === 'email-otp' ? (
                <>
                  管理画面を開くには、
                  <a className="underline" href="/sign-in">
                    パスキーで再ログイン
                  </a>
                  してください。
                </>
              ) : (
                'このページの表示権限がありません。'
              )}
            </Notice>
          )}
        </main>
      </div>
    </>
  )
  return (
    <ViewerContext.Provider value={{ ...current, refresh: viewer.refresh }}>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-100 focus:bg-primary focus:p-3 focus:text-primary-foreground"
      >
        メインコンテンツへ
      </a>
      {administrator || current.permissions.length ? (
        <ManagementProvider>{content}</ManagementProvider>
      ) : (
        content
      )}
    </ViewerContext.Provider>
  )
}
