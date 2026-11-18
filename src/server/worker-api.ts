import { env } from 'cloudflare:workers'
import { ConfigSchema } from './config'
import { createDatabase } from './db/database'
import { handleApi } from './api'

export const workerApi = async (request: Request) => {
  const config = ConfigSchema.safeParse(env)
  if (!config.success)
    return Response.json(
      { message: '認証サービスの接続設定が必要です。管理者にお問い合わせください。' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  const database = createDatabase(config.data.DATABASE_URL)
  try {
    return await handleApi(
      request,
      database.db,
      config.data,
      (message) => env.EMAIL.send(message),
      { ICONS: env.ICONS, IMAGES: env.IMAGES },
    )
  } finally {
    await database.close()
  }
}
