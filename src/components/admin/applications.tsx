import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { Blocks, KeyRound, Pencil, Plus, Trash2 } from 'lucide-react'
import { ResourceIcon } from '../resource-icon'
import { api, action } from '@/lib/api-client'
import { getApplicationCapabilities } from '@/lib/permissions'
import { useViewer } from '../app-shell'
import { ManagementContent, useManagementAction } from './shared'
import { Empty, Notice, PageHeader } from '../common'
import { ConfirmAction } from '../confirm-action'
import { Button } from '../ui/button'
import { Badge } from '../ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs'
import { ClientCredentialsDetails, ClientCredentialsSchema } from './application-credentials'

export const Applications = ({
  view,
  saved = false,
}: {
  view?: 'all' | 'mine'
  saved?: boolean
}) => {
  const viewer = useViewer()
  const navigate = useNavigate()
  const capabilities = getApplicationCapabilities(viewer.permissions)
  const tab = view === 'mine' || !capabilities.readAll ? 'mine' : 'all'
  const [navigationError, setNavigationError] = useState<string | null>(null)
  const mutation = useManagementAction()
  const [secret, setSecret] = useState<z.infer<typeof ClientCredentialsSchema> | null>(null)
  return (
    <>
      <PageHeader title="アプリケーション">
        {capabilities.create && (
          <Button className="rounded-md" asChild>
            <Link to="/applications/new" search={{ view: tab }}>
              <Plus />
              アプリを追加
            </Link>
          </Button>
        )}
      </PageHeader>
      <div className="mb-5">
        {navigationError ? (
          <Notice error>{navigationError}</Notice>
        ) : (
          (mutation.feedback ?? (saved ? <Notice>アプリケーションを保存しました。</Notice> : null))
        )}
      </div>
      <ManagementContent>
        {(data) => {
          const clients =
            tab === 'mine'
              ? data.clients.filter((client) => client.createdBy === viewer.user.id)
              : data.clients
          return (
            <Tabs
              value={tab}
              onValueChange={(value) => {
                if (value !== 'all' && value !== 'mine') return
                setNavigationError(null)
                void navigate({
                  to: '/applications',
                  search: { view: value },
                  replace: true,
                  resetScroll: false,
                }).catch((reason: unknown) =>
                  setNavigationError(
                    reason instanceof Error ? reason.message : '一覧を切り替えられませんでした。',
                  ),
                )
              }}
            >
              <TabsList
                className="mb-5 grid w-full auto-cols-fr grid-flow-col gap-1 p-1 sm:inline-flex sm:w-fit"
                aria-label="アプリケーションの表示範囲"
              >
                {capabilities.readAll && (
                  <TabsTrigger className="min-h-10 px-3 py-2 sm:px-4" value="all">
                    すべてのアプリ
                  </TabsTrigger>
                )}
                <TabsTrigger className="min-h-10 px-3 py-2 sm:px-4" value="mine">
                  自分が作成
                </TabsTrigger>
              </TabsList>
              <TabsContent value={tab}>
                <div className="surface overflow-hidden">
                  {!clients.length ? (
                    <Empty
                      icon={<Blocks />}
                      title={
                        tab === 'mine'
                          ? '自分が作成したアプリはありません。'
                          : 'アプリケーションはありません。'
                      }
                    >
                      {capabilities.create && (
                        <Button className="rounded-md" asChild>
                          <Link to="/applications/new" search={{ view: tab }}>
                            <Plus />
                            アプリを追加
                          </Link>
                        </Button>
                      )}
                    </Empty>
                  ) : (
                    <div className="space-y-1">
                      {clients.map((client) => (
                        <article
                          key={client.id}
                          className="grid grid-cols-[3rem_minmax(0,1fr)] items-start gap-4 p-4 sm:flex sm:flex-wrap sm:items-center sm:p-6"
                        >
                          <ResourceIcon src={client.icon}>
                            <Blocks size={22} />
                          </ResourceIcon>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className="min-w-0 break-words text-sm font-medium">
                                {client.name ?? '名称未設定'}
                              </h2>
                              <Badge
                                variant={client.disabled ? 'outline' : 'secondary'}
                                className="rounded-md text-[10px]"
                              >
                                {client.disabled ? '停止中' : '有効'}
                              </Badge>
                              {client.createdBy === viewer.user.id && tab === 'all' && (
                                <Badge variant="secondary" className="text-[10px]">
                                  自分が作成
                                </Badge>
                              )}
                            </div>
                            <p className="mt-2 truncate font-mono text-[10px] text-muted-foreground">
                              {client.clientId}
                            </p>
                            <p className="mt-1 text-[10px] text-muted-foreground">
                              {client.tokenEndpointAuthMethod === 'none'
                                ? 'Public · SPA'
                                : 'Confidential · サーバーアプリ'}
                            </p>
                          </div>
                          {(capabilities.manageAll ||
                            (capabilities.create && client.createdBy === viewer.user.id)) && (
                            <div className="col-span-2 flex flex-wrap items-center gap-1">
                              <Button variant="ghost" size="sm" asChild>
                                <Link
                                  to="/applications/$clientId/edit"
                                  params={{ clientId: client.clientId }}
                                  search={{ view: tab }}
                                  aria-label={`${client.name}を編集`}
                                >
                                  <Pencil />
                                  編集
                                </Link>
                              </Button>
                              <ConfirmAction
                                title={
                                  client.disabled
                                    ? 'このアプリを再開しますか？'
                                    : 'このアプリを停止しますか？'
                                }
                                description="停止すると、このアプリへの新しいログインと既存トークンの利用を停止します。"
                                disabled={mutation.pending}
                                onConfirm={() => {
                                  void mutation.run(() =>
                                    action('/admin/client/update', {
                                      id: client.clientId,
                                      name: client.name ?? '',
                                      redirectUris: client.redirectUris,
                                      postLogoutRedirectUris: client.postLogoutRedirectUris ?? [],
                                      disabled: !client.disabled,
                                    }),
                                  )
                                }}
                              >
                                <Button variant="ghost" size="sm">
                                  {client.disabled ? '再開' : '停止'}
                                </Button>
                              </ConfirmAction>
                              {client.tokenEndpointAuthMethod !== 'none' && (
                                <ConfirmAction
                                  title="secret を再発行しますか？"
                                  description="現在の secret は使えなくなります。接続先アプリの設定も更新してください。"
                                  onConfirm={() => {
                                    void mutation.run(
                                      async () =>
                                        setSecret(
                                          await api(
                                            '/admin/client/rotate',
                                            ClientCredentialsSchema,
                                            {
                                              id: client.clientId,
                                            },
                                          ),
                                        ),
                                      'secret を再発行しました。',
                                    )
                                  }}
                                  disabled={mutation.pending}
                                >
                                  <Button variant="ghost" size="icon" aria-label="secret を再発行">
                                    <KeyRound />
                                  </Button>
                                </ConfirmAction>
                              )}
                              <ConfirmAction
                                title="アプリを削除しますか？"
                                description="接続設定と、このアプリに発行したトークン・同意が削除されます。"
                                onConfirm={() => {
                                  void mutation.run(
                                    () => action('/admin/client/delete', { id: client.clientId }),
                                    'アプリを削除しました。',
                                  )
                                }}
                                disabled={mutation.pending}
                              >
                                <Button variant="ghost" size="icon" aria-label="アプリを削除">
                                  <Trash2 className="text-muted-foreground" />
                                </Button>
                              </ConfirmAction>
                            </div>
                          )}
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              </TabsContent>
            </Tabs>
          )
        }}
      </ManagementContent>
      <Dialog
        open={secret !== null}
        onOpenChange={(open) => {
          if (!open) setSecret(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>接続情報を保存してください。</DialogTitle>
            <DialogDescription>
              secret はこの画面でのみ表示します。接続先アプリの安全な場所に保存してください。
            </DialogDescription>
          </DialogHeader>
          {secret && <ClientCredentialsDetails value={secret} />}
          <Button className="mt-2 rounded-md" onClick={() => setSecret(null)}>
            保存しました
          </Button>
        </DialogContent>
      </Dialog>
    </>
  )
}
