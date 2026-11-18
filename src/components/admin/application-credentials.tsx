import { z } from 'zod'
import { CopyButton, Notice } from '../common'
import { Label } from '../ui/label'

export const ClientCredentialsSchema = z.object({
  clientId: z.string(),
  clientSecret: z.string().nullable(),
})

export const ClientCredentialsDetails = ({
  value,
}: {
  value: z.infer<typeof ClientCredentialsSchema>
}) => (
  <div className="grid gap-5">
    <div className="field">
      <Label>Client ID</Label>
      <div className="flex min-w-0 items-center rounded-xl border p-3">
        <code className="min-w-0 flex-1 break-all text-xs">{value.clientId}</code>
        <CopyButton value={value.clientId} label="Client ID をコピー" />
      </div>
    </div>
    {value.clientSecret ? (
      <div className="field">
        <Label>Client secret</Label>
        <div className="flex min-w-0 items-center rounded-xl border p-3">
          <code className="min-w-0 flex-1 break-all text-xs">{value.clientSecret}</code>
          <CopyButton value={value.clientSecret} label="Client secret をコピー" />
        </div>
      </div>
    ) : (
      <Notice>Public client では secret を使用しません。</Notice>
    )}
  </div>
)
