import { and, eq, exists, isNull, notExists, or, sql } from 'drizzle-orm'
import { getApplicationCapabilities, type Permission } from '../lib/permissions'
import type { Database } from './db/database'
import {
  applicationOwner,
  applicationProfile,
  applicationAllowedRole,
  applicationExposedRole,
  oauthClient,
  oauthAccessToken,
  oauthRefreshToken,
  oauthConsent,
  verification,
  userRole,
} from './db/schema'
import { validateRoleIds } from './permissions'

export const getApplicationRolePolicy = async (db: Database, clientId: string) => {
  const [allowed, exposed] = await Promise.all([
    db
      .select()
      .from(applicationAllowedRole)
      .where(eq(applicationAllowedRole.clientId, clientId))
      .orderBy(applicationAllowedRole.roleId),
    db
      .select()
      .from(applicationExposedRole)
      .where(eq(applicationExposedRole.clientId, clientId))
      .orderBy(applicationExposedRole.roleId),
  ])
  return {
    allowedRoleIds: allowed.length ? allowed.map((entry) => entry.roleId) : null,
    exposedRoleIds: exposed.map((entry) => entry.roleId),
  }
}

const applicationRoleCondition = (db: Database, userId: string | undefined) => {
  const forClient = eq(applicationAllowedRole.clientId, oauthClient.clientId)
  const unrestricted = notExists(db.select().from(applicationAllowedRole).where(forClient))
  if (userId === undefined) return unrestricted
  return or(
    unrestricted,
    exists(
      db
        .select()
        .from(applicationAllowedRole)
        .innerJoin(userRole, eq(userRole.roleId, applicationAllowedRole.roleId))
        .where(and(forClient, eq(userRole.userId, userId))),
    ),
  )
}

export const canUseApplication = async (db: Database, userId: string, clientId: string) => {
  const [client] = await db
    .select({ id: oauthClient.clientId })
    .from(oauthClient)
    .where(and(eq(oauthClient.clientId, clientId), applicationRoleCondition(db, userId)))
  return !!client
}

export const getApplicationProfiles = (
  db: Database,
  viewer: { userId: string; clientId?: string } | null,
) =>
  db
    .select({
      clientId: oauthClient.clientId,
      name: oauthClient.name,
      icon: oauthClient.icon,
      publicUrl: oauthClient.uri,
      description: applicationProfile.description,
      banner: applicationProfile.banner,
    })
    .from(oauthClient)
    .leftJoin(applicationProfile, eq(applicationProfile.clientId, oauthClient.clientId))
    .where(
      and(
        or(eq(oauthClient.disabled, false), isNull(oauthClient.disabled)),
        applicationRoleCondition(db, viewer?.userId),
        viewer?.clientId === undefined
          ? and(eq(oauthClient.referenceId, 'default'), eq(applicationProfile.discoverable, true))
          : eq(oauthClient.clientId, viewer.clientId),
      ),
    )
    .orderBy(oauthClient.name, oauthClient.clientId)

export const getApplicationRoleClaims = async (
  db: Database,
  userId: string,
  clientId: string,
  scopes: readonly string[],
) => {
  if (!scopes.includes('openid') || !scopes.includes('roles')) return {}
  const exposed = await db
    .select({ roleId: applicationExposedRole.roleId })
    .from(applicationExposedRole)
    .where(eq(applicationExposedRole.clientId, clientId))
    .orderBy(applicationExposedRole.roleId)
  const assigned = await db
    .select({ roleId: userRole.roleId })
    .from(userRole)
    .where(eq(userRole.userId, userId))
  return Object.fromEntries<boolean>(
    exposed.map(({ roleId }) => [
      `role.${roleId}`,
      assigned.some((entry) => entry.roleId === roleId),
    ]),
  )
}

// The caller owns the transaction; role locks also serialize deletion of referenced roles.
export const replaceApplicationRoles = async (
  db: Database,
  clientId: string,
  allowedRoleIds: string[] | null,
  exposedRoleIds: string[],
) => {
  const referenced = [...new Set([...(allowedRoleIds ?? []), ...exposedRoleIds])].sort()
  if (referenced.length) await validateRoleIds(db, referenced)
  await db.delete(applicationAllowedRole).where(eq(applicationAllowedRole.clientId, clientId))
  await db.delete(applicationExposedRole).where(eq(applicationExposedRole.clientId, clientId))
  if (allowedRoleIds)
    await db
      .insert(applicationAllowedRole)
      .values(allowedRoleIds.map((roleId) => ({ clientId, roleId })))
  if (exposedRoleIds.length)
    await db
      .insert(applicationExposedRole)
      .values(exposedRoleIds.map((roleId) => ({ clientId, roleId })))
}

export const revokeApplicationGrants = async (db: Database, clientId: string) => {
  await db.delete(oauthAccessToken).where(eq(oauthAccessToken.clientId, clientId))
  await db.delete(oauthRefreshToken).where(eq(oauthRefreshToken.clientId, clientId))
  await db.delete(oauthConsent).where(eq(oauthConsent.clientId, clientId))
  // Other verification rows contain non-JSON OTPs. CASE guards the JSON cast.
  await db.delete(verification).where(sql`case
    when ${verification.value} like '{"type":"authorization_code",%'
    then ${verification.value}::jsonb #>> '{query,client_id}'
    end = ${clientId}`)
}

export const getApplicationAccess = async (
  db: Database,
  permissions: readonly Permission[],
  userId: string,
  clientId: string,
) => {
  const capabilities = getApplicationCapabilities(permissions)
  if (!capabilities.access) return { read: false, manage: false }
  const [client] = await db
    .select({ createdBy: applicationOwner.createdBy })
    .from(oauthClient)
    .leftJoin(applicationOwner, eq(applicationOwner.clientId, oauthClient.clientId))
    .where(and(eq(oauthClient.clientId, clientId), eq(oauthClient.referenceId, 'default')))
    .limit(1)
  const own = capabilities.create && client?.createdBy === userId
  return {
    read: !!client && (capabilities.readAll || own),
    manage: !!client && (capabilities.manageAll || own),
  }
}
