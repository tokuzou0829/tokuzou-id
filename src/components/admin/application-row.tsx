import { useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Blocks, Ellipsis, Info, KeyRound, Pause, Pencil, Play, Trash2 } from 'lucide-react'
import type { z } from 'zod'
import { action, api } from '@/lib/api-client'
import type { ManagementData } from '@/lib/contracts'
import { cn } from '@/lib/utils'
import { CopyButton } from '../common'
import { ResourceIcon } from '../resource-icon'
import { Button } from '../ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog'
import { ClientCredentialsSchema } from './application-credentials'
import type { useManagementAction } from './shared'

export const ApplicationRow = ({
  client,
  view,
  owned,
  editable,
  mutation,
  onCredentials,
}: {
  client: ManagementData['clients'][number]
  view: 'all' | 'mine'
  owned: boolean
  editable: boolean
  mutation: ReturnType<typeof useManagementAction>
  onCredentials: (value: z.infer<typeof ClientCredentialsSchema>) => void
}) => {
  const [dialog, setDialog] = useState<'info' | 'status' | 'rotate' | 'delete' | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const name = client.name ?? '名称未設定'
  const publicClient = client.tokenEndpointAuthMethod === 'none'
  const kind = publicClient ? 'SPA' : 'サーバーアプリ'
  const listed = client.discoverable && !client.disabled
  const edit = {
    to: '/applications/$clientId/edit',
    params: { clientId: client.clientId },
    search: { view },
  } as const
  const confirmations = {
    status: {
      title: client.disabled ? 'このアプリを再開しますか？' : 'このアプリを停止しますか？',
      description: client.disabled
        ? 'このアプリへのログインを再開します。'
        : 'このアプリへの新しいログインと既存トークンの利用を停止します。',
      run: () =>
        mutation.run(() =>
          action('/admin/client/update', {
            id: client.clientId,
            name: client.name ?? '',
            redirectUris: client.redirectUris,
            postLogoutRedirectUris: client.postLogoutRedirectUris ?? [],
            disabled: !client.disabled,
          }),
        ),
    },
    rotate: {
      title: 'secret を再発行しますか？',
      description: '現在の secret は使えなくなります。接続先アプリの設定も更新してください。',
      run: () =>
        mutation.run(
          async () =>
            onCredentials(
              await api('/admin/client/rotate', ClientCredentialsSchema, { id: client.clientId }),
            ),
          'secret を再発行しました。',
        ),
    },
    delete: {
      title: 'アプリを削除しますか？',
      description: '接続設定と、このアプリに発行したトークン・同意が削除されます。',
      run: () =>
        mutation.run(
          () => action('/admin/client/delete', { id: client.clientId }),
          'アプリを削除しました。',
        ),
    },
  }
  const confirmation = dialog && dialog !== 'info' ? confirmations[dialog] : null
  const restoreFocus = (event: Event) => {
    event.preventDefault()
    trigger.current?.focus()
  }
  return (
    <article className="grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-x-3 py-4 sm:gap-x-4 sm:px-4">
      <ResourceIcon src={client.icon} className="size-11">
        <Blocks size={20} />
      </ResourceIcon>
      <div className="min-w-0">
        <h2 className="break-words text-sm font-semibold leading-5" aria-label={name}>
          {editable ? (
            <Link
              {...edit}
              aria-label={`${name}を編集`}
              className="rounded-sm underline-offset-4 hover:underline focus-visible:underline"
            >
              {name}
            </Link>
          ) : (
            name
          )}
        </h2>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs leading-5 text-muted-foreground">
          <span className={cn('inline-flex items-center gap-1.5', listed && 'text-foreground')}>
            <span
              aria-hidden="true"
              className={cn(
                'size-1.5 rounded-full',
                client.disabled
                  ? 'border border-muted-foreground'
                  : listed
                    ? 'bg-foreground'
                    : 'bg-muted-foreground/60',
              )}
            />
            {client.disabled ? '停止中' : listed ? 'みつけるで公開中' : '有効'}
          </span>
          <span aria-hidden="true">·</span>
          <span>{kind}</span>
          {owned && view === 'all' && <span className="hidden sm:inline">· 自分が作成</span>}
        </div>
        <p className="mt-1 hidden truncate font-mono text-[11px] text-muted-foreground sm:block">
          {client.clientId}
        </p>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            ref={trigger}
            size="icon"
            variant="ghost"
            className={cn('size-11', !editable && 'sm:hidden')}
            aria-label={`${name}の操作`}
            disabled={mutation.pending}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-44 [&_[role=menuitem]]:min-h-10"
          onCloseAutoFocus={(event) => {
            if (dialog) event.preventDefault()
          }}
        >
          {editable && (
            <DropdownMenuItem asChild>
              <Link {...edit}>
                <Pencil />
                編集
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setDialog('info')}>
            <Info />
            接続情報
          </DropdownMenuItem>
          {editable && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setDialog('status')}>
                {client.disabled ? <Play /> : <Pause />}
                {client.disabled ? '再開' : '停止'}
              </DropdownMenuItem>
              {!publicClient && (
                <DropdownMenuItem onSelect={() => setDialog('rotate')}>
                  <KeyRound />
                  secret を再発行
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant="destructive" onSelect={() => setDialog('delete')}>
                <Trash2 />
                アプリを削除
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog
        open={dialog === 'info'}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
      >
        <DialogContent onCloseAutoFocus={restoreFocus}>
          <DialogHeader>
            <DialogTitle className="break-words">{name}の接続情報</DialogTitle>
            <DialogDescription>
              {publicClient ? 'Public · SPA' : 'Confidential · サーバーアプリ'}
              {owned && ' · 自分が作成'}
            </DialogDescription>
          </DialogHeader>
          <div className="field">
            <span className="text-sm font-medium">Client ID</span>
            <div className="flex min-w-0 items-center gap-2 rounded-lg border p-3">
              <code className="min-w-0 flex-1 break-all text-xs">{client.clientId}</code>
              <CopyButton value={client.clientId} label="Client ID をコピー" />
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={!!confirmation}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
      >
        {confirmation && (
          <AlertDialogContent onCloseAutoFocus={restoreFocus}>
            <AlertDialogHeader>
              <AlertDialogTitle>{confirmation.title}</AlertDialogTitle>
              <AlertDialogDescription>{confirmation.description}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>キャンセル</AlertDialogCancel>
              <AlertDialogAction
                variant={dialog === 'delete' ? 'destructive' : 'default'}
                onClick={() => {
                  void confirmation.run()
                }}
              >
                確認して実行
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </article>
  )
}
