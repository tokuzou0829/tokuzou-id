import { and, eq, inArray, isNull, ne, or } from 'drizzle-orm'
import type { Database } from './db/database'
import { role, userRole, user } from './db/schema'
import { PermissionSchema, type Permission } from '../lib/permissions'
import { HttpError } from './errors'

export const ensureRoles = async (db: Pick<Database, 'insert'>) => {
  await db
    .insert(role)
    .values([
      { id: 'admin', name: '管理者', permissions: PermissionSchema.options },
      { id: 'user', name: '一般', permissions: [] },
    ])
    .onConflictDoNothing()
}
export const getUserAuthorization = async (db: Database, userId: string) => {
  const assigned = await db
    .select({ id: role.id, permissions: role.permissions })
    .from(userRole)
    .innerJoin(role, eq(role.id, userRole.roleId))
    .where(eq(userRole.userId, userId))
    .orderBy(role.id)
  const roleIds = assigned.map((entry) => entry.id)
  const administrator = roleIds.includes('admin')
  const permissions = administrator
    ? [...PermissionSchema.options]
    : [...new Set(assigned.flatMap((entry) => PermissionSchema.array().parse(entry.permissions)))]
  return { roleIds, administrator, permissions }
}
export const validateRoleIds = async (db: Database, roleIds: string[]) => {
  const assigned = await db
    .select({ id: role.id })
    .from(role)
    .where(inArray(role.id, roleIds))
    .orderBy(role.id)
    .for('update')
  if (assigned.length !== roleIds.length) throw new HttpError(400, 'ロールが見つかりません。')
}
// The caller owns the transaction and locks the settings and user rows.
export const replaceUserRoles = async (db: Database, userId: string, roleIds: string[]) => {
  await validateRoleIds(db, roleIds)
  await db.delete(userRole).where(eq(userRole.userId, userId))
  await db.insert(userRole).values(roleIds.map((roleId) => ({ userId, roleId })))
  // Better Auth's admin plugin uses its native comma-separated representation.
  await db
    .update(user)
    .set({ role: roleIds.join(',') })
    .where(eq(user.id, userId))
}
export const hasAnotherAdministrator = async (db: Database, userId: string) =>
  (
    await db
      .select({ id: user.id })
      .from(userRole)
      .innerJoin(user, eq(user.id, userRole.userId))
      .where(
        and(
          eq(userRole.roleId, 'admin'),
          ne(user.id, userId),
          or(eq(user.banned, false), isNull(user.banned)),
          eq(user.onboardingComplete, true),
        ),
      )
      .limit(1)
  ).length > 0
export const requirePermission = (permissions: Permission[], permission: Permission) => {
  if (!permissions.includes(permission)) throw new HttpError(403, 'この操作の権限がありません。')
}
