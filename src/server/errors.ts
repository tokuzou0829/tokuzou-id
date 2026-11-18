export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

export const assertOrigin = (request: Request, origin: string) => {
  if (request.headers.get('origin') !== origin)
    throw new HttpError(403, 'このリクエストは許可されていません。')
}

export const readBytes = async (request: Request, maxBytes: number) => {
  const reader = request.body?.getReader()
  if (!reader) throw new HttpError(400, '入力内容を確認してください。')
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      throw new HttpError(413, '入力が長すぎます。')
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}
export const readJson = async (request: Request): Promise<unknown> => {
  const bytes = await readBytes(request, 16_384)
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown
  } catch {
    throw new HttpError(400, '入力内容を確認してください。')
  }
}
