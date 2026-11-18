import { action } from '@/lib/api-client'
import { ManagementContent, useManagementAction } from './shared'
import { CopyButton, PageHeader } from '../common'
import { Switch } from '../ui/switch'
import { Label } from '../ui/label'

export const Settings = () => {
  const mutation = useManagementAction()
  return (
    <>
      <PageHeader title="設定" />
      <div className="mb-6">{mutation.feedback}</div>
      <ManagementContent>
        {(data) => (
          <div className="max-w-2xl space-y-12">
            <section className="flex items-center justify-between gap-6">
              <Label htmlFor="public-registration">公開登録を許可する</Label>
              <Switch
                id="public-registration"
                checked={data.settings.registrationMode === 'public'}
                disabled={mutation.pending}
                onCheckedChange={(checked) => {
                  void mutation.run(
                    () =>
                      action('/admin/settings', {
                        registrationMode: checked ? 'public' : 'invite',
                      }),
                    checked ? '公開登録を有効にしました。' : '招待のみに切り替えました。',
                  )
                }}
              />
            </section>
            {[
              { label: 'Issuer', value: data.settings.issuer },
              {
                label: 'Discovery URL',
                value: `${data.settings.issuer}/.well-known/openid-configuration`,
              },
            ].map((item) => (
              <section key={item.label}>
                <h2 className="mb-3 text-sm font-medium">{item.label}</h2>
                <div className="flex items-center gap-2 rounded-md bg-muted px-3 py-2">
                  <code className="min-w-0 flex-1 break-all text-xs">{item.value}</code>
                  <CopyButton value={item.value} label={`${item.label} をコピー`} />
                </div>
              </section>
            ))}
          </div>
        )}
      </ManagementContent>
    </>
  )
}
