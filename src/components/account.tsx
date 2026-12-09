import { useState, type FormEvent } from 'react'
import { Blocks, Fingerprint, Laptop, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { AccountSchema } from '@/lib/contracts'
import { iconMutationBody } from '@/lib/icons'
import { IconPicker } from './icon-picker'
import { ResourceIcon } from './resource-icon'
import { action } from '@/lib/api-client'
import { authClient } from '@/lib/auth-client'
import { useResource } from '@/lib/use-resource'
import { useViewer } from './app-shell'
import { Empty, Loading, Notice, PageHeader, PendingIcon, date } from './common'
import { ConfirmAction } from './confirm-action'
import { Button } from './ui/button'
import { Badge } from './ui/badge'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs'

export const Account = () => {
  const viewer = useViewer()
  const canManageSecurity = viewer.session.assurance === 'passkey'
  const resource = useResource('/account', AccountSchema)
  const [name, setName] = useState(viewer.user.name)
  const [icon, setIcon] = useState<File | null | undefined>(undefined)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const run = async (operation: () => Promise<unknown>, success: string) => {
    setPending(true)
    setError('')
    setMessage('')
    try {
      await operation()
      viewer.refresh()
      resource.refresh()
      setMessage(success)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '処理に失敗しました。')
    } finally {
      setPending(false)
    }
  }
  const add = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      const result = await authClient.passkey.addPasskey()
      if (result.error)
        throw new Error(
          'パスキーを追加できませんでした。端末の認証を完了して、もう一度お試しください。',
        )
    }, 'パスキーを追加しました。')
  }
  return (
    <>
      <PageHeader title="マイアカウント" />
      {(error || resource.error) && (
        <div className="mb-5">
          <Notice error>{error || resource.error?.message}</Notice>
        </div>
      )}
      {message && (
        <div className="mb-5">
          <Notice>{message}</Notice>
        </div>
      )}
      <Tabs defaultValue="profile">
        <TabsList className="mb-6 grid w-full grid-cols-2 gap-1 rounded-md p-1 sm:inline-flex sm:w-fit">
          <TabsTrigger className="min-h-10 rounded-md px-3 py-2 sm:px-5" value="profile">
            プロフィール
          </TabsTrigger>
          <TabsTrigger className="min-h-10 rounded-md px-3 py-2 sm:px-5" value="security">
            パスキー
          </TabsTrigger>
          <TabsTrigger className="min-h-10 rounded-md px-3 py-2 sm:px-5" value="sessions">
            セッション
          </TabsTrigger>
          <TabsTrigger className="min-h-10 rounded-md px-3 py-2 sm:px-5" value="apps">
            連携アプリ
          </TabsTrigger>
        </TabsList>
        <TabsContent value="profile">
          <section className="surface max-w-2xl p-6 sm:p-8">
            <form
              className="grid gap-6"
              onSubmit={(e) => {
                e.preventDefault()
                void run(async () => {
                  await action('/account/profile', iconMutationBody({ name }, icon))
                  setIcon(undefined)
                }, 'プロフィールを保存しました。')
              }}
            >
              <IconPicker
                label="プロフィール画像"
                current={viewer.user.image}
                value={icon}
                onChange={setIcon}
                disabled={pending}
              />
              <div className="field">
                <Label htmlFor="account-name">表示名</Label>
                <Input
                  id="account-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  maxLength={100}
                  required
                />
              </div>
              <div className="field">
                <Label htmlFor="account-email">メールアドレス</Label>
                <Input id="account-email" value={viewer.user.email} readOnly />
              </div>
              <Button className="w-fit rounded-md px-6" disabled={pending}>
                {pending && <PendingIcon />}変更を保存
              </Button>
            </form>
          </section>
          <section className="surface mt-6 max-w-2xl p-6 sm:p-8">
            <h2 className="font-medium">アカウントの削除</h2>
            <p className="mb-5 mt-2 text-sm text-muted-foreground">
              アカウントと登録情報を削除します。この操作は取り消せません。
            </p>
            {canManageSecurity ? (
              <ConfirmAction
                title="アカウントを削除しますか？"
                description={`${viewer.user.email} のアカウント、パスキー、すべてのセッション、アプリへの同意を削除します。この操作は取り消せません。招待制の場合、削除後はもう一度招待を受けるまでアカウントを作成できません。`}
                destructive
                disabled={pending}
                onConfirm={() => {
                  void run(async () => {
                    await action('/account/delete', {})
                    window.location.assign('/sign-in')
                  }, 'アカウントを削除しました。')
                }}
              >
                <Button variant="destructive">アカウントを削除</Button>
              </ConfirmAction>
            ) : (
              <PasskeySignInLink />
            )}
          </section>
        </TabsContent>
        <TabsContent value="security">
          <section className="surface overflow-hidden">
            <div className="p-6">
              <h2 className="mb-2 font-medium">登録済みのパスキー</h2>
              {!canManageSecurity && <PasskeySignInLink />}
            </div>
            {!resource.data ? (
              <div className="p-6">
                <Loading />
              </div>
            ) : (
              <div className="space-y-1">
                {resource.data.passkeys.map((key) =>
                  canManageSecurity ? (
                    <PasskeyRow
                      key={key.id}
                      passkey={key}
                      pending={pending}
                      rename={(newName) => {
                        void run(async () => {
                          const result = await authClient.passkey.updatePasskey({
                            id: key.id,
                            name: newName,
                          })
                          if (result.error) throw new Error(result.error.message)
                        }, 'パスキーの名前を変更しました。')
                      }}
                      remove={() => {
                        void run(
                          () => action('/account/passkey/delete', { id: key.id }),
                          'パスキーを削除しました。',
                        )
                      }}
                    />
                  ) : (
                    <p key={key.id} className="px-6 pb-4">
                      {key.name ?? 'パスキー'}
                    </p>
                  ),
                )}
              </div>
            )}
            {canManageSecurity && (
              <form onSubmit={add} className="p-6">
                <Button className="rounded-md" disabled={pending}>
                  {pending ? <PendingIcon /> : <Plus />}追加
                </Button>
              </form>
            )}
          </section>
        </TabsContent>
        <TabsContent value="sessions">
          <section className="surface overflow-hidden">
            <div className="px-6 py-5 font-medium">ログイン中の端末</div>
            {resource.data?.sessions.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center gap-4 p-6 last:border-0">
                <span className="flex size-11 items-center justify-center rounded-lg bg-muted text-primary">
                  <Laptop size={22} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="max-w-xl truncate text-xs">{item.userAgent ?? '不明な端末'}</p>
                  <p className="mt-2 text-[10px] text-muted-foreground">
                    ログイン {date(item.createdAt)}
                  </p>
                </div>
                {item.current ? (
                  <Badge className="rounded-md" variant="secondary">
                    この端末
                  </Badge>
                ) : (
                  <ConfirmAction
                    title="このセッションを終了しますか？"
                    description="この端末でのログイン状態と、関連するトークンを失効させます。"
                    onConfirm={() => {
                      void run(
                        () => action('/account/session/revoke', { id: item.id }),
                        'セッションを終了しました。',
                      )
                    }}
                    disabled={pending}
                  >
                    <Button variant="outline" className="rounded-md" size="sm">
                      終了
                    </Button>
                  </ConfirmAction>
                )}
              </div>
            ))}
          </section>
        </TabsContent>
        <TabsContent value="apps">
          <section className="surface overflow-hidden">
            <div className="px-6 py-5 font-medium">連携しているアプリ</div>
            {!resource.data?.consents.length ? (
              <Empty icon={<Blocks />} title="連携アプリはまだありません。" />
            ) : (
              resource.data.consents.map((consent) => (
                <div
                  key={consent.id}
                  className="flex flex-wrap items-center gap-4 p-6 last:border-0"
                >
                  <ResourceIcon src={consent.icon} className="size-11">
                    <Blocks size={20} />
                  </ResourceIcon>
                  <div className="min-w-0 flex-1">
                    <h2 className="text-sm font-medium">{consent.name ?? '連携アプリ'}</h2>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {consent.scopes.join(' · ')}
                    </p>
                    <p className="mt-1 text-[10px] text-muted-foreground">
                      連携日 {date(consent.createdAt)}
                    </p>
                  </div>
                  <ConfirmAction
                    title="アプリの連携を解除しますか？"
                    description="このアプリへの同意と発行済みトークンが取り消されます。次回のログインには再度同意が必要です。"
                    disabled={pending}
                    onConfirm={() => {
                      void run(
                        () => action('/account/consent/revoke', { id: consent.id }),
                        'アプリの連携を解除しました。',
                      )
                    }}
                  >
                    <Button variant="outline" className="rounded-md" size="sm">
                      連携を解除
                    </Button>
                  </ConfirmAction>
                </div>
              ))
            )}
          </section>
        </TabsContent>
      </Tabs>
    </>
  )
}

const PasskeySignInLink = () => (
  <a className="text-sm underline" href="/sign-in">
    この操作にはパスキーで再ログインしてください。
  </a>
)

const PasskeyRow = ({
  passkey,
  pending,
  rename,
  remove,
}: {
  passkey: {
    id: string
    name: string | null
    backedUp: boolean
    deviceType: string
    createdAt: string | null
  }
  pending: boolean
  rename: (name: string) => void
  remove: () => void
}) => {
  const [name, setName] = useState(passkey.name ?? 'マイパスキー')
  return (
    <div className="flex flex-wrap items-center gap-4 p-6">
      <span className="flex size-11 items-center justify-center rounded-lg bg-secondary text-primary">
        <Fingerprint size={22} />
      </span>
      <div className="min-w-48 flex-1">
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            rename(name)
          }}
        >
          <Input
            className="max-w-xs"
            aria-label="パスキーの名前"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={100}
            required
          />
          <Button variant="ghost" size="sm" disabled={pending || name === passkey.name}>
            名前を保存
          </Button>
        </form>
        <p className="mt-1 flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <ShieldCheck size={12} />
          {passkey.backedUp ? '同期されたパスキー' : 'この認証器のパスキー'} ·{' '}
          {date(passkey.createdAt)}
        </p>
      </div>
      <ConfirmAction
        title="このパスキーを削除しますか？"
        description="このパスキーではログインできなくなります。最後のパスキーは削除できません。"
        disabled={pending}
        onConfirm={remove}
      >
        <Button variant="ghost" size="icon" aria-label="パスキーを削除">
          <Trash2 />
        </Button>
      </ConfirmAction>
    </div>
  )
}
