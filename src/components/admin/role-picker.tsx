import type { ManagementData } from '@/lib/contracts'

export const RolePicker = ({
  roles,
  value,
  onChange,
  disabled,
  label,
  description = '1つ以上選択してください。複数のロールを指定できます。',
}: {
  roles: ManagementData['roles']
  value: string[]
  onChange: (roleIds: string[]) => void
  disabled?: boolean
  label: string
  description?: string
}) => (
  <fieldset className="grid gap-3" disabled={disabled}>
    <legend className="mb-2 text-sm font-medium">{label}</legend>
    <p className="text-xs text-muted-foreground">{description}</p>
    <div className="grid max-h-48 gap-3 overflow-y-auto p-1">
      {roles.map((entry) => (
        <label key={entry.id} className="flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            aria-label={entry.name}
            checked={value.includes(entry.id)}
            onChange={(event) =>
              onChange(
                event.target.checked ? [...value, entry.id] : value.filter((id) => id !== entry.id),
              )
            }
          />
          {entry.name}
          <code className="text-xs text-muted-foreground">{entry.id}</code>
        </label>
      ))}
    </div>
  </fieldset>
)
