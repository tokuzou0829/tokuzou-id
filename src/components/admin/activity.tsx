import { Activity as ActivityIcon } from 'lucide-react'
import { ManagementContent } from './shared'
import { Empty, PageHeader, date } from '../common'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table'

export const Activity = () => (
  <>
    <PageHeader title="アクティビティ" />
    <ManagementContent>
      {(data) => (
        <div className="surface overflow-hidden">
          {data.audit.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">日時</TableHead>
                  <TableHead>操作</TableHead>
                  <TableHead>対象</TableHead>
                  <TableHead className="pr-6">実行ユーザー</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.audit.map((event) => (
                  <TableRow key={event.id}>
                    <TableCell className="py-5 pl-6 text-xs">{date(event.createdAt)}</TableCell>
                    <TableCell className="text-xs font-medium">{event.action}</TableCell>
                    <TableCell className="max-w-56 truncate font-mono text-[10px] text-muted-foreground">
                      {event.target ?? '—'}
                    </TableCell>
                    <TableCell className="max-w-48 truncate pr-6 font-mono text-[10px] text-muted-foreground">
                      {event.actorId ?? 'システム'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <Empty icon={<ActivityIcon />} title="記録はまだありません。" />
          )}
          <p className="px-6 py-3 text-[10px] text-muted-foreground">
            最新100件を表示します。確認コードやトークンは記録しません。
          </p>
        </div>
      )}
    </ManagementContent>
  </>
)
