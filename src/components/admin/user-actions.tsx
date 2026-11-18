import { useRef, useState } from 'react'
import { Ellipsis } from 'lucide-react'
import type { ManagementData } from '@/lib/contracts'
import { Button } from '../ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu'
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

export const UserActions = ({
  account,
  pending,
  remove,
  toggleStatus,
}: {
  account: ManagementData['users'][number]
  pending: boolean
  remove: () => void
  toggleStatus: () => void
}) => {
  const [confirming, setConfirming] = useState<'delete' | 'status' | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            variant="ghost"
            size="icon-sm"
            aria-label={`${account.email}の操作`}
            disabled={pending}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (confirming) event.preventDefault()
          }}
        >
          <DropdownMenuItem
            disabled={!account.onboardingComplete}
            onSelect={() => setConfirming('status')}
          >
            {account.banned ? '再開' : '停止'}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirming('delete')}>
            削除
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null)
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            trigger.current?.focus()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirming === 'delete'
                ? 'このアカウントを削除しますか？'
                : account.banned
                  ? 'このユーザーを再開しますか？'
                  : 'このユーザーを停止しますか？'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirming === 'delete'
                ? `${account.email} のアカウント、パスキー、セッション、アプリへの同意を削除します。この操作は取り消せません。招待制の場合、削除後はもう一度招待を受けるまでアカウントを作成できません。`
                : '停止するとログインと既存のトークンが利用できなくなります。'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>キャンセル</AlertDialogCancel>
            <AlertDialogAction
              variant={confirming === 'delete' ? 'destructive' : 'default'}
              onClick={confirming === 'delete' ? remove : toggleStatus}
            >
              確認して実行
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
