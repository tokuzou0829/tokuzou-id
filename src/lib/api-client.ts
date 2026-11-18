import { z } from 'zod'

const MessageSchema = z.object({ message: z.string().optional() })
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}
export const api = async <T extends z.ZodType>(path: string, schema: T, body?: unknown) => {
  const multipart = body instanceof FormData
  const response = await fetch(`/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined || multipart ? {} : { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: multipart ? body : JSON.stringify(body) }),
  })
  const data: unknown = await response.json()
  if (!response.ok)
    throw new ApiError(
      response.status,
      MessageSchema.safeParse(data).data?.message ?? '処理に失敗しました。',
    )
  return schema.parse(data)
}
export const OkSchema = z.object({ ok: z.boolean() })
export const action = (path: string, body: unknown) => api(path, OkSchema, body)
