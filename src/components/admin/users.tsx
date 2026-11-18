import { useState } from 'react'
import { Search, Users as UsersIcon } from 'lucide-react'
import { ManagementSchema, type ManagementData } from '@/lib/contracts'
import { ResourceIcon } from '../resource-icon'
import { action } from '@/lib/api-client'
import { useResource } from '@/lib/use-resource'
import { useViewer, useManagement } from '../app-shell'
import { ManagementContent, useManagementAction } from './shared'
import { Empty, Notice, PageHeader, date } from '../common'
import { UserActions } from './user-actions'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { RolePicker } from './role-picker'
import { Badge } from '../ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table'

export const UsersPage = () => {
  const viewer = useViewer()
  const resource = useManagement()
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<ManagementData['users'][number] | null>(null)
  const [roleIds, setRoleIds] = useState<string[]>(['user'])
  const results = useResource(`/admin/overview?q=${encodeURIComponent(query)}`, ManagementSchema)
  const mutation = useManagementAction()
  const administrator = viewer.user.roleIds.includes('admin')
  const writable = viewer.permissions.includes('users:write')
  return (
    <>
      <PageHeader title="ユーザー" />
      <form
        className="mb-8 flex max-w-md gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          setQuery(search)
        }}
      >
        <div className="relative flex-1">
          <Search className="absolute left-3 top-3 size-4 text-muted-foreground" />
          <Input
            className="h-10 pl-10"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="名前・メールアドレス"
            aria-label="ユーザーを検索"
            maxLength={100}
          />
        </div>
        <Button type="submit" variant="secondary" className="h-10">
          検索
        </Button>
      </form>
      <div className="mb-5">
        {mutation.feedback}
        {results.error && <Notice error>{results.error.message}</Notice>}
      </div>
      <ManagementContent>
        {(original) => {
          const data = query ? (results.data ?? original) : original
          return !data.users.length ? (
            <Empty icon={<UsersIcon />} title="ユーザーが見つかりません。" />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>名前</TableHead>
                  <TableHead>メールアドレス</TableHead>
                  <TableHead>ロール</TableHead>
                  <TableHead>状態</TableHead>
                  <TableHead>登録日</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.users.map((account) => (
                  <TableRow key={account.id}>
                    <TableCell>
                      <span className="flex items-center gap-3">
                        <ResourceIcon src={account.image} className="size-8 text-xs">
                          {account.name.slice(0, 1)}
                        </ResourceIcon>
                        {account.name}
                      </span>
                    </TableCell>
                    <TableCell>{account.email}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {account.roleIds.map((id) => (
                          <Badge key={id} variant="secondary">
                            {data.roles.find((entry) => entry.id === id)?.name ?? id}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell>
                      {account.banned ? '停止中' : account.onboardingComplete ? '有効' : '登録中'}
                    </TableCell>
                    <TableCell className="text-xs">{date(account.createdAt)}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-2">
                        {administrator && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={mutation.pending || !account.onboardingComplete}
                            onClick={() => {
                              setEditing(account)
                              setRoleIds(account.roleIds)
                            }}
                          >
                            ロールを変更
                          </Button>
                        )}
                        {writable && (administrator || !account.roleIds.includes('admin')) && (
                          <UserActions
                            account={account}
                            pending={mutation.pending}
                            remove={() => {
                              void mutation.run(async () => {
                                await action('/admin/user/delete', { id: account.id })
                                if (account.id === viewer.user.id) {
                                  window.location.assign('/sign-in')
                                  return
                                }
                                results.refresh()
                              }, 'アカウントを削除しました。')
                            }}
                            toggleStatus={() => {
                              void mutation.run(async () => {
                                await action('/admin/user', {
                                  id: account.id,
                                  banned: !account.banned,
                                  roleIds: account.roleIds,
                                })
                                results.refresh()
                              })
                            }}
                          />
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )
        }}
      </ManagementContent>
      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
      >
        <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>ロールを変更</DialogTitle>
            <DialogDescription>変更後、このユーザーは再ログインが必要です。</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-5"
            onSubmit={(event) => {
              event.preventDefault()
              if (editing)
                void mutation.run(async () => {
                  await action('/admin/user', {
                    id: editing.id,
                    banned: editing.banned ?? false,
                    roleIds,
                  })
                  results.refresh()
                  setEditing(null)
                })
            }}
          >
            <div className="text-sm">{editing?.email}</div>
            <RolePicker
              label="ロール"
              roles={resource.data?.roles ?? []}
              value={roleIds}
              onChange={setRoleIds}
              disabled={mutation.pending}
            />
            {mutation.feedback}
            <Button disabled={mutation.pending || !roleIds.length}>保存</Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
