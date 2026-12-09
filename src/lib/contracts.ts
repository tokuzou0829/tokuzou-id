import { z } from 'zod'
import { PermissionSchema, RoleSchema, RoleIdsSchema, OptionalRoleIdsSchema } from './permissions'

export const EmailSchema = z.email().trim().toLowerCase()
const FlowPurposeSchema = z.enum(['register', 'recover', 'login'])
export type FlowPurpose = z.infer<typeof FlowPurposeSchema>
export const StartFlowSchema = z.strictObject({
  email: EmailSchema,
  purpose: FlowPurposeSchema,
  inviteCode: z
    .string()
    .trim()
    .max(80)
    .transform((value) => value.replace(/[-\s]/g, '').toUpperCase())
    .optional(),
})
export const StartFlowResultSchema = z.object({
  ok: z.literal(true),
  next: z.enum(['invite', 'otp']),
})
export const InvitationInputSchema = z.strictObject({
  label: z.string().trim().min(1).max(80),
  email: EmailSchema.optional(),
  roleIds: RoleIdsSchema.default(['user']),
  maxUses: z.number().int().min(1).max(1_000_000).nullable().default(1),
  expiresInDays: z.number().int().min(1).max(365).default(7),
})
export const EmailInvitationInputSchema = z.strictObject({
  email: EmailSchema,
  roleIds: RoleIdsSchema.default(['user']),
})
export const VerifyFlowSchema = z.strictObject({
  otp: z.string().regex(/^\d{6}$/),
  purpose: FlowPurposeSchema.optional(),
  oauth_query: z.string().min(1).optional(),
})
export const VerifyFlowResultSchema = z.object({
  ok: z.literal(true),
  redirectTo: z.string().optional(),
})
export const FinishFlowSchema = z.strictObject({ name: z.string().trim().min(1).max(100) })
export const PublicUrlSchema = z
  .url({ protocol: /^https?$/, normalize: true })
  .max(2048)
  .refine((value) => {
    const url = URL.parse(value)
    return !!url && !url.username && !url.password
  })
export const ClientInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(500).nullable().optional(),
  publicUrl: PublicUrlSchema.nullable().optional(),
  discoverable: z.boolean().optional(),
  type: z.enum(['confidential', 'public']),
  redirectUris: z.array(z.url()).min(1).max(20),
  postLogoutRedirectUris: z.array(z.url()).max(20).default([]),
  allowedRoleIds: RoleIdsSchema.nullable().default(null),
  exposedRoleIds: OptionalRoleIdsSchema.default([]),
})
export const StatusSchema = z.object({
  registrationMode: z.enum(['invite', 'public']),
  issuer: z.string(),
})
export const ViewerSchema = z.object({
  user: z.object({
    id: z.string(),
    email: z.string(),
    name: z.string(),
    image: z.string().nullable(),
    roleIds: z.array(z.string()),
    onboardingComplete: z.boolean(),
  }),
  session: z.object({ id: z.string(), assurance: z.string() }),
  enrollment: z
    .object({ purpose: z.enum(['register', 'recover']), passkeyRegistered: z.boolean() })
    .nullable(),
  permissions: z.array(PermissionSchema),
})
export type Viewer = z.infer<typeof ViewerSchema>
export const ApplicationProfileSchema = z.object({
  clientId: z.string(),
  name: z.string().nullable(),
  icon: z.string().nullable(),
  description: z.string().nullable(),
  publicUrl: PublicUrlSchema.nullable().catch(null),
  banner: z.string().nullable(),
})
export const DiscoverSchema = z.array(ApplicationProfileSchema)
export type ApplicationProfile = z.infer<typeof ApplicationProfileSchema>
export const ClientSchema = ApplicationProfileSchema.extend({
  id: z.string(),
  discoverable: z.boolean(),
  disabled: z.boolean().nullable(),
  redirectUris: z.array(z.string()),
  postLogoutRedirectUris: z.array(z.string()).nullable(),
  tokenEndpointAuthMethod: z.string().nullable(),
  createdAt: z.string().nullable(),
  createdBy: z.string().nullable(),
  allowedRoleIds: z.array(z.string()).nullable(),
  exposedRoleIds: z.array(z.string()),
})
export const AuditSchema = z.object({
  id: z.string(),
  action: z.string(),
  target: z.string().nullable(),
  actorId: z.string().nullable(),
  createdAt: z.string(),
})
export const ManagementSchema = z.object({
  counts: z.object({
    users: z.number(),
    clients: z.number(),
    sessions: z.number(),
    invitations: z.number(),
  }),
  settings: StatusSchema,
  users: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      image: z.string().nullable(),
      email: z.string(),
      roleIds: z.array(z.string()),
      banned: z.boolean().nullable(),
      onboardingComplete: z.boolean(),
      createdAt: z.string(),
    }),
  ),
  clients: z.array(ClientSchema),
  invitations: z.array(
    z.object({
      id: z.string(),
      email: z.string().nullable(),
      label: z.string().nullable(),
      roleIds: z.array(z.string()),
      maxUses: z.number().nullable(),
      usedCount: z.number(),
      createdAt: z.string(),
      expiresAt: z.string(),
      acceptedAt: z.string().nullable(),
      revokedAt: z.string().nullable(),
    }),
  ),
  audit: z.array(AuditSchema),
  roles: z.array(RoleSchema),
})
export type ManagementData = z.infer<typeof ManagementSchema>
export const AccountSchema = z.object({
  passkeys: z.array(
    z.object({
      id: z.string(),
      name: z.string().nullable(),
      backedUp: z.boolean(),
      deviceType: z.string(),
      createdAt: z.string().nullable(),
    }),
  ),
  sessions: z.array(
    z.object({
      id: z.string(),
      userAgent: z.string().nullable(),
      createdAt: z.string(),
      current: z.boolean(),
    }),
  ),
  consents: z.array(
    z.object({
      id: z.string(),
      clientId: z.string(),
      name: z.string().nullable(),
      icon: z.string().nullable(),
      scopes: z.array(z.string()),
      createdAt: z.string(),
    }),
  ),
})
