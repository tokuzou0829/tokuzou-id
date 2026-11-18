import { useState, type FormEvent } from 'react'
import { action } from '@/lib/api-client'
import { PermissionSchema, permissionLabels, type Permission } from '@/lib/permissions'
import { useManagement } from '../app-shell'
import { ManagementContent, useManagementAction } from './shared'
import { PageHeader, PendingIcon } from '../common'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table'
import { ConfirmAction } from '../confirm-action'

export const Roles = () => {
  const resource = useManagement()
  const mutation = useManagementAction()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [id, setId] = useState('')
  const [name, setName] = useState('')
  const [permissions, setPermissions] = useState<Permission[]>([])
  const edit = (roleId?: string) => {
    const entry = resource.data?.roles.find((entry) => entry.id === roleId)
    setEditing(!!entry)
    setId(entry?.id ?? '')
    setName(entry?.name ?? '')
    setPermissions(entry?.permissions ?? [])
    setOpen(true)
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (await mutation.run(() => action('/admin/role', { id, name, permissions }))) setOpen(false)
  }
  return (
    <>
      <PageHeader title="ロール">
        <Button onClick={() => edit()}>ロールを追加</Button>
      </PageHeader>
      <div className="mb-6">{mutation.feedback}</div>
      <ManagementContent>
        {(data) => (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>名前</TableHead>
                <TableHead>権限</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.roles.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell>{entry.name}</TableCell>
                  <TableCell className="max-w-lg whitespace-normal text-sm">
                    {entry.id === 'admin'
                      ? 'すべて（アプリ管理を含む）'
                      : entry.permissions.length
                        ? entry.permissions
                            .map((permission) => permissionLabels[permission])
                            .join('、')
                        : 'アカウントの利用'}
                  </TableCell>
                  <TableCell>
                    {!entry.builtIn && (
                      <div className="flex justify-end gap-2">
                        <Button variant="ghost" size="sm" onClick={() => edit(entry.id)}>
                          編集
                        </Button>
                        <ConfirmAction
                          title="ロールを削除しますか？"
                          description="ユーザーや招待に使用されているロールは削除できません。"
                          onConfirm={() => {
                            void mutation.run(
                              () => action('/admin/role/delete', { id: entry.id }),
                              'ロールを削除しました。',
                            )
                          }}
                          disabled={mutation.pending}
                        >
                          <Button variant="ghost" size="sm">
                            削除
                          </Button>
                        </ConfirmAction>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </ManagementContent>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? 'ロールを編集' : 'ロールを追加'}</DialogTitle>
            <DialogDescription>管理権限を設定します。</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-5"
            onSubmit={(event) => {
              void submit(event)
            }}
          >
            <div className="field">
              <Label htmlFor="role-id">ID</Label>
              <Input
                id="role-id"
                value={id}
                onChange={(event) => setId(event.target.value)}
                pattern="[a-z][a-z0-9_-]{1,39}"
                required
                disabled={editing}
              />
            </div>
            <div className="field">
              <Label htmlFor="role-name">名前</Label>
              <Input
                id="role-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={60}
                required
              />
            </div>
            <fieldset className="grid gap-3">
              <legend className="mb-3 text-sm font-medium">権限</legend>
              {PermissionSchema.options.map((permission) => (
                <label className="flex items-center gap-3 text-sm" key={permission}>
                  <input
                    type="checkbox"
                    checked={permissions.includes(permission)}
                    onChange={(event) =>
                      setPermissions((current) =>
                        event.target.checked
                          ? [...current, permission]
                          : current.filter((value) => value !== permission),
                      )
                    }
                  />
                  {permissionLabels[permission]}
                </label>
              ))}
            </fieldset>
            {mutation.feedback}
            <Button disabled={mutation.pending}>{mutation.pending && <PendingIcon />}保存</Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
