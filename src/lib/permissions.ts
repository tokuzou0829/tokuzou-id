import { z } from 'zod'

export const PermissionSchema = z.enum([
  'users:read',
  'users:write',
  'invitations:manage',
  'settings:manage',
  'activity:read',
  'applications:create',
  'applications:read_all',
  'applications:manage_all',
])
export type Permission = z.infer<typeof PermissionSchema>
export const OptionalRoleIdsSchema = z
  .array(z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/))
  .max(50)
  .transform((values) => [...new Set(values)].sort())
export const RoleIdsSchema = OptionalRoleIdsSchema.refine((values) => values.length > 0, {
  message: 'ロールを1つ以上選択してください。',
})
export const permissionLabels: Record<Permission, string> = {
  'users:read': 'ユーザーの閲覧',
  'users:write': 'ユーザーの停止・再開・削除',
  'invitations:manage': '招待の作成・取消・削除',
  'settings:manage': '登録方式の変更',
  'activity:read': 'アクティビティの閲覧',
  'applications:create': 'アプリケーションの作成',
  'applications:read_all': 'すべてのアプリケーションの閲覧',
  'applications:manage_all': 'すべてのアプリケーションの管理',
}
export const getApplicationCapabilities = (permissions: readonly Permission[]) => {
  const create = permissions.includes('applications:create')
  const manageAll = permissions.includes('applications:manage_all')
  const readAll = manageAll || permissions.includes('applications:read_all')
  return { create, manageAll, readAll, access: create || readAll }
}
export const RoleInputSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/),
  name: z.string().trim().min(1).max(60),
  permissions: z
    .array(PermissionSchema)
    .max(PermissionSchema.options.length)
    .transform((values) => [...new Set(values)]),
})
export const RoleSchema = RoleInputSchema.extend({ builtIn: z.boolean() })
