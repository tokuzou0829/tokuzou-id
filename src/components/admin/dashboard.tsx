import { useViewer } from '../app-shell'
import { CopyButton, PageHeader, date } from '../common'
import { Button } from '../ui/button'
import { ManagementContent } from './shared'
import { getApplicationCapabilities } from '@/lib/permissions'

export const Dashboard = () => {
  const viewer = useViewer()
  const administrator =
    viewer.session.assurance === 'passkey' && viewer.user.roleIds.includes('admin')
  const applications = getApplicationCapabilities(viewer.permissions)
  if (!administrator && !viewer.permissions.length)
    return (
      <>
        <PageHeader title="アカウント" />
        <Button asChild>
          <a href="/account">アカウント設定</a>
        </Button>
      </>
    )
  return (
    <ManagementContent>
      {(data) => (
        <>
          <PageHeader title="概要">
            {applications.create && (
              <Button asChild>
                <a href="/applications">アプリを追加</a>
              </Button>
            )}
          </PageHeader>
          <div className="mb-14 flex flex-wrap gap-x-16 gap-y-6">
            {[
              (administrator ||
                viewer.permissions.includes('users:read') ||
                viewer.permissions.includes('users:write')) && {
                title: 'ユーザー',
                value: data.counts.users,
              },
              applications.access && { title: 'アプリケーション', value: data.counts.clients },
              administrator && { title: 'セッション', value: data.counts.sessions },
              viewer.permissions.includes('invitations:manage') && {
                title: '有効な招待',
                value: data.counts.invitations,
              },
            ]
              .filter((item) => item !== false)
              .map((item) => (
                <section key={item.title}>
                  <h2 className="mb-3 text-sm text-muted-foreground">{item.title}</h2>
                  <p className="stat-number">{item.value}</p>
                </section>
              ))}
          </div>
          {viewer.permissions.includes('activity:read') && (
            <section className="mb-12">
              <div className="mb-5 flex items-center justify-between">
                <h2 className="font-medium">アクティビティ</h2>
                <a href="/activity" className="text-sm">
                  すべて表示
                </a>
              </div>
              <div className="space-y-1">
                {data.audit.slice(0, 5).map((event) => (
                  <div
                    key={event.id}
                    className="flex flex-wrap justify-between gap-3 rounded-md px-3 py-3 hover:bg-muted"
                  >
                    <span className="text-sm">{event.action}</span>
                    <time className="text-xs text-muted-foreground">{date(event.createdAt)}</time>
                  </div>
                ))}
              </div>
            </section>
          )}
          <section>
            <h2 className="mb-3 text-sm font-medium">Issuer</h2>
            <div className="flex max-w-lg items-center justify-between gap-3 rounded-md bg-muted px-3 py-2">
              <code className="min-w-0 break-all text-xs">{data.settings.issuer}</code>
              <CopyButton value={data.settings.issuer} label="issuer をコピー" />
            </div>
          </section>
        </>
      )}
    </ManagementContent>
  )
}
