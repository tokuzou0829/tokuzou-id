import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { Blocks, Plus } from 'lucide-react'
import { ApplicationRow } from './application-row'
import { getApplicationCapabilities } from '@/lib/permissions'
import { useViewer } from '../app-shell'
import { ManagementContent, useManagementAction } from './shared'
import { Empty, Notice, PageHeader } from '../common'
import { Button } from '../ui/button'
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
                    <div className="divide-y border-y">
                      {clients.map((client) => (
                        <ApplicationRow
                          key={client.id}
                          client={client}
                          owned={client.createdBy === viewer.user.id}
                          editable={
                            capabilities.manageAll ||
                            (capabilities.create && client.createdBy === viewer.user.id)
                          }
                          view={tab}
                          mutation={mutation}
                          onCredentials={setSecret}
                        />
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
