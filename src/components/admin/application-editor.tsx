import { useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowLeft } from 'lucide-react'
import { z } from 'zod'
import { api, action } from '@/lib/api-client'
import { iconMutationBody } from '@/lib/icons'
import type { ManagementData } from '@/lib/contracts'
import { getApplicationCapabilities } from '@/lib/permissions'
import { useViewer } from '../app-shell'
import { Notice, PageHeader, PendingIcon } from '../common'
import { ApplicationArtworkEditor } from './application-artwork-editor'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Textarea } from '../ui/textarea'
import { Switch } from '../ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { ManagementContent, useManagementAction } from './shared'
import { RolePicker } from './role-picker'
import { ClientCredentialsDetails, ClientCredentialsSchema } from './application-credentials'

type Client = ManagementData['clients'][number]
const uriLines = (value: string) =>
  value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

export const ApplicationEditor = ({
  clientId,
  view,
}: {
  clientId?: string
  view?: 'all' | 'mine'
}) => {
  const viewer = useViewer()
  const capabilities = getApplicationCapabilities(viewer.permissions)
  const listView = view === 'mine' || !capabilities.readAll ? 'mine' : 'all'
  return (
    <div className="max-w-4xl">
      <Link
        to="/applications"
        search={{ view: listView }}
        className="mb-5 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft size={16} />
        アプリケーション一覧に戻る
      </Link>
      <PageHeader title={clientId ? 'アプリケーションを編集' : 'アプリケーションを追加'} />
      <ManagementContent>
        {({ clients, roles }) => {
          const client = clientId ? clients.find((entry) => entry.clientId === clientId) : null
          if (clientId && !client)
            return <Notice error>アプリケーションが見つからないか、編集権限がありません。</Notice>
          const editable = client
            ? capabilities.manageAll || (capabilities.create && client.createdBy === viewer.user.id)
            : capabilities.create
          if (!editable)
            return <Notice error>このアプリケーションを編集する権限がありません。</Notice>
          return (
            <ApplicationForm
              key={client?.clientId ?? 'new'}
              client={client ?? null}
              roles={roles}
              view={listView}
            />
          )
        }}
      </ManagementContent>
    </div>
  )
}

const ApplicationForm = ({
  client,
  roles,
  view,
}: {
  client: Client | null
  roles: ManagementData['roles']
  view: 'all' | 'mine'
}) => {
  const mutation = useManagementAction()
  const [name, setName] = useState(client?.name ?? '')
  const [icon, setIcon] = useState<File | null | undefined>(undefined)
  const [banner, setBanner] = useState<File | null | undefined>(undefined)
  const [description, setDescription] = useState(client?.description ?? '')
  const [publicUrl, setPublicUrl] = useState(client?.publicUrl ?? '')
  const [discoverable, setDiscoverable] = useState(client?.discoverable ?? false)
  const [type, setType] = useState<'confidential' | 'public'>(
    client?.tokenEndpointAuthMethod === 'none' ? 'public' : 'confidential',
  )
  const [uris, setUris] = useState(client?.redirectUris.join('\n') ?? '')
  const [logoutUris, setLogoutUris] = useState(client?.postLogoutRedirectUris?.join('\n') ?? '')
  const [allowedRoleIds, setAllowedRoleIds] = useState<string[] | null>(
    client?.allowedRoleIds ?? null,
  )
  const [exposedRoleIds, setExposedRoleIds] = useState<string[]>(client?.exposedRoleIds ?? [])
  const [secret, setSecret] = useState<z.infer<typeof ClientCredentialsSchema> | null>(null)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    const input = {
      name,
      description: description.trim() || null,
      publicUrl: publicUrl.trim() || null,
      discoverable,
      redirectUris: uriLines(uris),
      postLogoutRedirectUris: uriLines(logoutUris),
      allowedRoleIds,
      exposedRoleIds,
    }
    await mutation.run(async () => {
      if (client) {
        await action(
          '/admin/client/update',
          iconMutationBody(
            { ...input, id: client.clientId, disabled: client.disabled ?? false },
            icon,
            banner,
          ),
        )
        setIcon(undefined)
        setBanner(undefined)
      } else {
        setSecret(
          await api(
            '/admin/client',
            ClientCredentialsSchema,
            iconMutationBody({ ...input, type }, icon, banner),
          ),
        )
      }
    }, 'アプリケーションを保存しました。')
  }
  if (secret)
    return (
      <section className="surface grid gap-6 p-5 sm:p-8" aria-labelledby="app-credentials-title">
        <div>
          <h2 id="app-credentials-title" className="text-lg font-semibold">
            接続情報を保存してください。
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            secret はこの画面でのみ表示します。接続先アプリの安全な場所に保存してください。
          </p>
        </div>
        <ClientCredentialsDetails value={secret} />
        <div className="flex justify-end">
          <Button className="h-11" asChild>
            <Link to="/applications" search={{ view, saved: true }}>
              保存しました
            </Link>
          </Button>
        </div>
      </section>
    )
  return (
    <form
      onSubmit={(e) => {
        void save(e)
      }}
      className="surface grid gap-6 p-5 sm:p-8"
    >
      <div className="grid items-start gap-6 md:grid-cols-[minmax(0,0.95fr)_minmax(0,1fr)] sm:gap-8">
        <ApplicationArtworkEditor
          icon={{ current: client?.icon, value: icon, onChange: setIcon }}
          banner={{ current: client?.banner, value: banner, onChange: setBanner }}
          disabled={mutation.pending}
        />
        <div className="grid min-w-0 gap-5">
          <div className="field">
            <Label htmlFor="app-name">アプリ名</Label>
            <Input
              id="app-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={100}
              placeholder="マイアプリ"
              required
            />
          </div>
          <div className="field">
            <Label htmlFor="app-description">説明（任意）</Label>
            <Textarea
              id="app-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={500}
              rows={3}
            />
          </div>
          <div className="field">
            <Label htmlFor="app-public-url">公開URL（任意）</Label>
            <Input
              id="app-public-url"
              type="url"
              value={publicUrl}
              onChange={(e) => setPublicUrl(e.target.value)}
              maxLength={2048}
              placeholder="https://app.example.com/"
            />
            <p className="text-xs text-muted-foreground">利用者がアプリを開くためのURLです。</p>
          </div>
        </div>
      </div>
      <div className="flex items-center justify-between gap-4 rounded-lg bg-muted p-4">
        <div className="field">
          <Label htmlFor="app-discoverable">みつけるで公開</Label>
          <p id="discover-hint" className="text-xs leading-relaxed text-muted-foreground">
            このアプリを利用できるユーザーの「みつける」に表示します。
            利用ロールを制限しない場合は、ログイン前のトップページでも紹介されることがあります。
          </p>
        </div>
        <Switch
          id="app-discoverable"
          checked={discoverable}
          onCheckedChange={setDiscoverable}
          aria-describedby="discover-hint"
          disabled={mutation.pending}
        />
      </div>
      <div className="field">
        <Label htmlFor="app-type">アプリの種類</Label>
        <Select
          value={type}
          onValueChange={(v) => {
            if (v === 'public' || v === 'confidential') setType(v)
          }}
          disabled={client !== null}
        >
          <SelectTrigger id="app-type" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="confidential">サーバーアプリ（Confidential）</SelectItem>
            <SelectItem value="public">SPA（Public）</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="field">
        <Label htmlFor="app-access">利用できるユーザー</Label>
        <Select
          value={allowedRoleIds === null ? 'all' : 'roles'}
          onValueChange={(value) => setAllowedRoleIds(value === 'all' ? null : [])}
          disabled={mutation.pending}
        >
          <SelectTrigger id="app-access" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全ユーザー</SelectItem>
            <SelectItem value="roles">指定したロールを持つユーザー</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {allowedRoleIds !== null && (
        <RolePicker
          label="利用を許可するロール"
          description="いずれかのロールが必要です。管理者にもこの条件を適用します。"
          roles={roles}
          value={allowedRoleIds}
          onChange={setAllowedRoleIds}
          disabled={mutation.pending}
        />
      )}
      <RolePicker
        label="クレームとして公開するロール"
        description="選択は任意です。roles スコープを許可すると、role.<ID> に所属の有無を true / false で返します。"
        roles={roles}
        value={exposedRoleIds}
        onChange={setExposedRoleIds}
        disabled={mutation.pending}
      />

      <div className="field">
        <Label htmlFor="app-uris">リダイレクト URI</Label>
        <Textarea
          id="app-uris"
          className="min-h-24 font-mono text-xs"
          placeholder="https://app.example.com/callback"
          value={uris}
          onChange={(e) => setUris(e.target.value)}
          required
        />
        <p className="text-xs leading-5 text-muted-foreground">
          完全一致する URL を1行に1つ入力します。localhost とローカル IP に限り HTTP
          も使用できます。 すべてのアプリで PKCE を使用します。
        </p>
      </div>
      <div className="field">
        <Label htmlFor="logout-uris">ログアウト後の URI（任意）</Label>
        <Textarea
          id="logout-uris"
          className="font-mono text-xs"
          value={logoutUris}
          onChange={(e) => setLogoutUris(e.target.value)}
          placeholder="https://app.example.com/"
        />
      </div>
      {mutation.feedback}
      <div className="flex flex-wrap justify-end gap-3">
        <Button variant="outline" className="h-11" asChild>
          <Link to="/applications" search={{ view }}>
            キャンセル
          </Link>
        </Button>
        <Button
          className="h-11 rounded-md"
          disabled={mutation.pending || allowedRoleIds?.length === 0}
        >
          {mutation.pending && <PendingIcon />}保存する
        </Button>
      </div>
    </form>
  )
}
