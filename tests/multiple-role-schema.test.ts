import { expect, it } from 'vitest'
import { createTestDatabase } from './database'
import { ensureRoles } from '../src/server/permissions'
import { invitation, invitationRole, role, user, userRole } from '../src/server/db/schema'
import { multipleRoleStatements } from '../scripts/multiple-role-statements'

it('adds role relationships to an existing database, preserves assignments and can run again', async () => {
  const database = await createTestDatabase()
  try {
    await database.pg.exec('drop table identity_user_role, identity_invitation_role')
    await ensureRoles(database.db)
    await database.db
      .insert(role)
      .values({ id: 'reader', name: 'Reader', permissions: ['users:read'] })
    await database.db.insert(user).values([
      {
        id: 'admin',
        name: 'Admin',
        email: 'admin@example.test',
        role: 'admin',
        onboardingComplete: true,
      },
      {
        id: 'member',
        name: 'Member',
        email: 'member@example.test',
        role: 'reader,user',
        onboardingComplete: true,
      },
      { id: 'pending', name: 'Pending', email: 'pending@example.test', role: null },
    ])
    await database.db.insert(invitation).values({
      id: 'invite',
      invitedBy: 'admin',
      roleId: 'reader',
      expiresAt: new Date(Date.now() + 86400_000),
    })
    for (const repeat of [1, 2]) {
      await database.pg.transaction((tx) => tx.exec(multipleRoleStatements.join(';\n')))
      expect(
        await database.db.select().from(userRole).orderBy(userRole.userId, userRole.roleId),
        `run ${repeat}`,
      ).toEqual([
        { userId: 'admin', roleId: 'admin' },
        { userId: 'member', roleId: 'reader' },
        { userId: 'member', roleId: 'user' },
        { userId: 'pending', roleId: 'user' },
      ])
      expect(await database.db.select().from(invitationRole)).toEqual([
        { invitationId: 'invite', roleId: 'reader' },
      ])
    }
    await database.db
      .insert(user)
      .values({ id: 'invalid', name: 'Invalid', email: 'invalid@example.test', role: 'unknown' })
    await expect(
      database.pg.transaction((tx) => tx.exec(multipleRoleStatements.join(';\n'))),
    ).rejects.toThrow()
    expect(await database.db.select().from(userRole)).toHaveLength(4)
  } finally {
    await database.pg.close()
  }
})
