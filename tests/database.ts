import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api'
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'
import { is } from 'drizzle-orm'
import * as schema from '../src/server/db/schema'
import type { Config } from '../src/server/config'
import { testAppOrigin } from './config'
import type { Database } from '../src/server/db/database'
import { replaceUserRoles } from '../src/server/permissions'
import { eq } from 'drizzle-orm'

export const setTestRoles = async (db: Database, roleIds: string[], userId?: string) =>
  db.transaction(async (tx) => {
    const users = await tx
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(userId ? eq(schema.user.id, userId) : undefined)
    for (const account of users) await replaceUserRoles(tx, account.id, roleIds)
  })

export const testConfig: Config = {
  AUTH_BASE_URL: testAppOrigin,
  PASSKEY_RP_ID: 'localhost',
  EMAIL_FROM: 'identity@example.test',
  BOOTSTRAP_ADMIN_EMAIL: 'admin@example.test',
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:4444/postgres',
  BETTER_AUTH_SECRET: 'local-test-secret-only-32-characters-minimum',
}
export const createTestDatabase = async () => {
  const pg = new PGlite()
  const statements = await generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema))
  await pg.exec(statements.join(';\n'))
  const db = drizzle(pg, { schema })
  const reset = () =>
    pg.exec(
      `TRUNCATE ${Object.values(schema)
        .flatMap((table) => (is(table, PgTable) ? [`"${getTableConfig(table).name}"`] : []))
        .join(', ')} CASCADE`,
    )
  return { db, pg, reset }
}
