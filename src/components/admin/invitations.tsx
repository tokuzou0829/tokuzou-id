import { useState, type FormEvent } from 'react'
import { z } from 'zod'
import { action, api } from '@/lib/api-client'
import { useViewer } from '../app-shell'
import { ManagementContent, useManagementAction } from './shared'
import { CopyButton, Empty, Notice, PageHeader, PendingIcon, date } from '../common'
import { ConfirmAction } from '../confirm-action'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { RolePicker } from './role-picker'
import { Badge } from '../ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table'
import { MailPlus } from 'lucide-react'

const CreatedCodeSchema = z.object({ id: z.string(), code: z.string(), url: z.string() })
export const Invitations = () => {
  const viewer = useViewer()
  const mutation = useManagementAction()
  const [dialog, setDialog] = useState<'code' | 'email' | null>(null)
  const [label, setLabel] = useState('')
  const [email, setEmail] = useState('')
  const [roleIds, setRoleIds] = useState<string[]>(['user'])
  const [limit, setLimit] = useState('1')
  const [unlimited, setUnlimited] = useState(false)
  const [days, setDays] = useState('7')
  const [created, setCreated] = useState<z.infer<typeof CreatedCodeSchema> | null>(null)
  const open = (kind: 'code' | 'email') => {
    setDialog(kind)
    setLabel('')
    setEmail('')
    setRoleIds(['user'])
    setLimit('1')
    setUnlimited(false)
    setDays('7')
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const saved = await mutation.run(
      async () => {
        if (dialog === 'email')
          await action('/admin/invite', { email: email.trim().toLowerCase(), roleIds })
        else
          setCreated(
            await api('/admin/invite/code', CreatedCodeSchema, {
              label,
              ...(email.trim() ? { email: email.trim().toLowerCase() } : {}),
              roleIds,
              maxUses: unlimited ? null : Number(limit),
              expiresInDays: Number(days),
            }),
          )
      },
      dialog === 'email' ? '招待メールを送信しました。' : '招待コードを作成しました。',
    )
    if (saved) setDialog(null)
  }
  return (
    <>
      <PageHeader title="招待">
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => open('email')}>
            メールで招待
          </Button>
          <Button onClick={() => open('code')}>招待コードを作成</Button>
        </div>
      </PageHeader>
      <div className="mb-6">{mutation.feedback}</div>
      <ManagementContent>
        {(data) => (
          <>
            {!data.invitations.length ? (
              <Empty icon={<MailPlus />} title="招待はありません。" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>名前</TableHead>
                    <TableHead>メールアドレス</TableHead>
                    <TableHead>ロール</TableHead>
                    <TableHead>利用回数</TableHead>
                    <TableHead>有効期限</TableHead>
                    <TableHead>状態</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.invitations.map((invite) => {
                    const active =
                      !invite.revokedAt &&
                      !invite.acceptedAt &&
                      new Date(invite.expiresAt) > new Date() &&
                      (invite.maxUses === null || invite.usedCount < invite.maxUses)
                    return (
                      <TableRow key={invite.id}>
                        <TableCell>{invite.label ?? invite.email ?? '招待コード'}</TableCell>
                        <TableCell>{invite.email ?? '指定なし'}</TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {invite.roleIds.map((id) => (
                              <Badge key={id} variant="secondary">
                                {data.roles.find((entry) => entry.id === id)?.name ?? id}
                              </Badge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell>
                          {invite.usedCount} / {invite.maxUses ?? '無制限'}
                        </TableCell>
                        <TableCell className="text-xs">{date(invite.expiresAt)}</TableCell>
                        <TableCell>
                          {invite.revokedAt
                            ? '取消済み'
                            : new Date(invite.expiresAt) <= new Date()
                              ? '期限切れ'
                              : invite.acceptedAt ||
                                  (invite.maxUses !== null && invite.usedCount >= invite.maxUses)
                                ? '上限到達'
                                : '有効'}
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-2">
                            {active && (
                              <ConfirmAction
                                title="招待を取り消しますか？"
                                description="この招待では新しいアカウントを登録できなくなります。"
                                onConfirm={() => {
                                  void mutation.run(
                                    () => action('/admin/invite/revoke', { id: invite.id }),
                                    '招待を取り消しました。',
                                  )
                                }}
                                disabled={mutation.pending}
                              >
                                <Button variant="ghost" size="sm">
                                  取消
                                </Button>
                              </ConfirmAction>
                            )}
                            <ConfirmAction
                              title="招待を削除しますか？"
                              description="招待を一覧から削除し、この招待による登録を終了します。登録済みのアカウントは残ります。この操作は取り消せません。"
                              disabled={mutation.pending}
                              onConfirm={() => {
                                void mutation.run(
                                  () => action('/admin/invite/delete', { id: invite.id }),
                                  '招待を削除しました。',
                                )
                              }}
                            >
                              <Button variant="ghost" size="sm">
                                削除
                              </Button>
                            </ConfirmAction>
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            )}
          </>
        )}
      </ManagementContent>
      <Dialog
        open={dialog !== null}
        onOpenChange={(value) => {
          if (!value) setDialog(null)
        }}
      >
        <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{dialog === 'code' ? '招待コードを作成' : 'メールで招待'}</DialogTitle>
            <DialogDescription>招待の条件を設定します。</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              void submit(event)
            }}
            className="grid gap-5"
          >
            {dialog === 'code' && (
              <div className="field">
                <Label htmlFor="invite-label">名前</Label>
                <Input
                  id="invite-label"
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                  maxLength={80}
                  required
                />
              </div>
            )}
            <div className="field">
              <Label htmlFor="invite-email">
                {dialog === 'code' ? '利用者メールアドレス（任意）' : 'メールアドレス'}
              </Label>
              <Input
                id="invite-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required={dialog === 'email'}
              />
            </div>
            <div className="field">
              <ManagementContent>
                {(data) => (
                  <RolePicker
                    label="付与するロール"
                    roles={data.roles}
                    value={roleIds}
                    onChange={setRoleIds}
                    disabled={mutation.pending || !viewer.user.roleIds.includes('admin')}
                  />
                )}
              </ManagementContent>
            </div>
            {dialog === 'code' && (
              <>
                <div className="grid grid-cols-2 gap-4">
                  <div className="field">
                    <Label htmlFor="invite-limit">利用上限{email && '（1回）'}</Label>
                    <Input
                      id="invite-limit"
                      type="number"
                      min={1}
                      max={1000000}
                      value={email ? '1' : limit}
                      onChange={(event) => setLimit(event.target.value)}
                      disabled={unlimited || !!email}
                      required={!unlimited}
                    />
                  </div>
                  <div className="field">
                    <Label htmlFor="invite-days">有効日数</Label>
                    <Input
                      id="invite-days"
                      type="number"
                      min={1}
                      max={365}
                      value={days}
                      onChange={(event) => setDays(event.target.value)}
                      required
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={unlimited && !email}
                    disabled={!!email}
                    onChange={(event) => setUnlimited(event.target.checked)}
                  />
                  利用回数を制限しない
                </label>
              </>
            )}
            {mutation.feedback}
            <Button disabled={mutation.pending || !roleIds.length}>
              {mutation.pending && <PendingIcon />}
              {dialog === 'code' ? '作成' : '送信'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!created}
        onOpenChange={(value) => {
          if (!value) setCreated(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>招待コード</DialogTitle>
            <DialogDescription>作成した招待コードをコピーします。</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-3 rounded-md bg-muted px-3 py-4">
            <code className="min-w-0 flex-1 break-all text-sm">{created?.code}</code>
            <CopyButton value={created?.code ?? ''} label="招待コードをコピー" />
          </div>
          <Label>招待リンク</Label>
          <div className="flex items-center gap-3 rounded-md bg-muted px-3 py-3">
            <code className="min-w-0 flex-1 break-all text-xs">{created?.url}</code>
            <CopyButton value={created?.url ?? ''} label="招待リンクをコピー" />
          </div>
          <Notice>このコードは再表示できません。</Notice>
          <Button onClick={() => setCreated(null)}>閉じる</Button>
        </DialogContent>
      </Dialog>
    </>
  )
}
