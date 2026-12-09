export {
  user,
  session,
  account,
  verification,
  jwks,
  passkey,
  oauthClient,
  oauthResource,
  oauthClientResource,
  oauthRefreshToken,
  oauthAccessToken,
  oauthConsent,
  oauthClientAssertion,
  rateLimit,
  userRelations,
  sessionRelations,
  accountRelations,
  passkeyRelations,
  oauthClientRelations,
  oauthResourceRelations,
  oauthClientResourceRelations,
  oauthRefreshTokenRelations,
  oauthAccessTokenRelations,
  oauthConsentRelations,
} from './auth-schema'
import {
  pgTable,
  boolean,
  text,
  timestamp,
  integer,
  index,
  uniqueIndex,
  check,
  primaryKey,
} from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { user, oauthClient } from './auth-schema'

export const applicationOwner = pgTable(
  'identity_application_owner',
  {
    clientId: text('client_id')
      .primaryKey()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
  },
  (t) => [index('identity_application_owner_creator_idx').on(t.createdBy)],
)

export const role = pgTable('identity_role', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  permissions: text('permissions').array().notNull().default([]),
})

export const applicationProfile = pgTable('identity_application_profile', {
  clientId: text('client_id')
    .primaryKey()
    .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
  description: text('description'),
  banner: text('banner'),
  discoverable: boolean('discoverable').notNull().default(false),
})

export const applicationAllowedRole = pgTable(
  'identity_application_allowed_role',
  {
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    roleId: text('role_id')
      .notNull()
      .references(() => role.id),
  },
  (t) => [
    primaryKey({ columns: [t.clientId, t.roleId] }),
    index('identity_application_allowed_role_role_idx').on(t.roleId),
  ],
)

export const applicationExposedRole = pgTable(
  'identity_application_exposed_role',
  {
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    roleId: text('role_id')
      .notNull()
      .references(() => role.id),
  },
  (t) => [
    primaryKey({ columns: [t.clientId, t.roleId] }),
    index('identity_application_exposed_role_role_idx').on(t.roleId),
  ],
)

export const userRole = pgTable(
  'identity_user_role',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    roleId: text('role_id')
      .notNull()
      .references(() => role.id),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.roleId] }),
    index('identity_user_role_role_idx').on(t.roleId),
  ],
)

export const identitySettings = pgTable('identity_settings', {
  id: text('id').primaryKey(),
  registrationMode: text('registration_mode', { enum: ['invite', 'public'] })
    .notNull()
    .default('invite'),
  bootstrapAdminId: text('bootstrap_admin_id'),
})
export const invitation = pgTable(
  'invitation',
  {
    id: text('id').primaryKey(),
    email: text('email'),
    label: text('label'),
    codeHash: text('code_hash').unique(),
    roleId: text('role_id')
      .notNull()
      .default('user')
      .references(() => role.id),
    maxUses: integer('max_uses').default(1),
    usedCount: integer('used_count').notNull().default(0),
    invitedBy: text('invited_by').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    expiresAt: timestamp('expires_at').notNull(),
    acceptedAt: timestamp('accepted_at'),
    revokedAt: timestamp('revoked_at'),
  },
  (t) => [
    index('invitation_email_idx').on(t.email),
    check('invitation_max_uses_positive', sql`${t.maxUses} is null or ${t.maxUses} > 0`),
    check(
      'invitation_used_count_valid',
      sql`${t.usedCount} >= 0 and (${t.maxUses} is null or ${t.usedCount} <= ${t.maxUses})`,
    ),
  ],
)
export const invitationRole = pgTable(
  'identity_invitation_role',
  {
    invitationId: text('invitation_id')
      .notNull()
      .references(() => invitation.id, { onDelete: 'cascade' }),
    roleId: text('role_id')
      .notNull()
      .references(() => role.id),
  },
  (t) => [
    primaryKey({ columns: [t.invitationId, t.roleId] }),
    index('identity_invitation_role_role_idx').on(t.roleId),
  ],
)

export const invitationRedemption = pgTable(
  'invitation_redemption',
  {
    id: text('id').primaryKey(),
    invitationId: text('invitation_id')
      .notNull()
      .references(() => invitation.id),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('invitation_redemption_once').on(t.invitationId, t.userId)],
)
export const identityFlow = pgTable('identity_flow', {
  id: text('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  email: text('email').notNull(),
  purpose: text('purpose', { enum: ['register', 'recover', 'login'] }).notNull(),
  credentialId: text('credential_id'),
  invitationId: text('invitation_id').references(() => invitation.id),
  expiresAt: timestamp('expires_at').notNull(),
  consumedAt: timestamp('consumed_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})
export const auditEvent = pgTable('audit_event', {
  id: text('id').primaryKey(),
  actorId: text('actor_id'),
  action: text('action').notNull(),
  target: text('target'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})
export const identityRateLimit = pgTable('identity_rate_limit', {
  key: text('key').primaryKey(),
  count: integer('count').notNull(),
  resetsAt: timestamp('resets_at').notNull(),
})
