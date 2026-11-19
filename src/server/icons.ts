import { z } from 'zod'
import { ICON_INPUT_TYPES, ICON_SIZE, MAX_ICON_BYTES } from '../lib/icons'
import { HttpError, readBytes, readJson } from './errors'
import { hashToken } from './identity'
import type { Config } from './config'

export type IconBindings = Pick<Env, 'ICONS' | 'IMAGES'>
type IconChange = { file?: File; remove: boolean }
type ImageResource = { kind: 'avatars' | 'applications' | 'banners'; id: string }
const imageKeyPattern = /^(avatars|applications|banners)\/[a-f0-9]{32}\/[a-f0-9-]{36}\.jpg$/
const ImageInfoSchema = z.object({
  format: z.enum(ICON_INPUT_TYPES),
  width: z.number().int().positive().max(16_384),
  height: z.number().int().positive().max(16_384),
})

const readChange = (form: FormData, key: 'icon' | 'banner'): IconChange => {
  const removeKey = key === 'icon' ? 'removeIcon' : 'removeBanner'
  const file = form.has(key) ? z.instanceof(File).parse(form.get(key)) : undefined
  const remove = form.has(removeKey)
  if (remove) z.literal('true').parse(form.get(removeKey))
  if (file && (remove || file.size === 0)) throw new HttpError(400, '画像を選び直してください。')
  if (file && file.size > MAX_ICON_BYTES)
    throw new HttpError(413, '画像は10MB以内で選んでください。')
  return { file, remove }
}

export const readImageMutation = async <T extends z.ZodType>(
  request: Request,
  schema: T,
  target: 'account' | 'application' = 'account',
) => {
  const unchanged: IconChange = { remove: false }
  if (!request.headers.get('content-type')?.startsWith('multipart/form-data'))
    return { data: schema.parse(await readJson(request)), icon: unchanged, banner: unchanged }
  const allowed =
    target === 'application'
      ? ['data', 'icon', 'removeIcon', 'banner', 'removeBanner']
      : ['data', 'icon', 'removeIcon']
  const bytes = await readBytes(
    request,
    MAX_ICON_BYTES * (target === 'application' ? 2 : 1) + 32_768,
  )
  const form = await new Response(bytes, {
    headers: { 'Content-Type': request.headers.get('content-type')! },
  })
    .formData()
    .catch(() => {
      throw new HttpError(400, 'アップロード内容を確認してください。')
    })
  for (const key of form.keys())
    if (!allowed.includes(key) || form.getAll(key).length !== 1)
      throw new HttpError(400, 'アップロード内容を確認してください。')
  const value = z.string().max(16_384).parse(form.get('data'))
  const parsed: unknown = (() => {
    try {
      return JSON.parse(value) as unknown
    } catch {
      throw new HttpError(400, '入力内容を確認してください。')
    }
  })()
  return {
    data: schema.parse(parsed),
    icon: readChange(form, 'icon'),
    banner: readChange(form, 'banner'),
  }
}

const prepareImage = async (
  bindings: IconBindings | undefined,
  change: IconChange | undefined,
  width: number,
  height: number,
) => {
  if (!change?.file) return change?.remove ? null : undefined
  if (!bindings) throw new HttpError(503, '画像ストレージの設定が必要です。')
  const file = change.file
  const metadata = await bindings.IMAGES.info(file.stream()).catch(() => {
    throw new HttpError(400, '画像を読み込めませんでした。別の画像を選んでください。')
  })
  const info = ImageInfoSchema.safeParse(metadata)
  if (!info.success || info.data.width * info.data.height > 100_000_000)
    throw new HttpError(400, 'JPEG・PNG・WebP・GIF・AVIFの画像を選んでください。')
  const result = await bindings.IMAGES.input(file.stream())
    .transform({ width, height, fit: 'cover', gravity: 'center' })
    .output({ format: 'image/jpeg', quality: 90, background: '#ffffff', anim: false })
    .catch(() => {
      throw new HttpError(400, '画像を変換できませんでした。別の画像を選んでください。')
    })
  return result.response().arrayBuffer()
}

const prefixFor = async (resource: ImageResource) =>
  `${resource.kind}/${(await hashToken(resource.id)).slice(0, 32)}/`
const objectKey = (
  url: string,
  config: Pick<Config, 'AUTH_BASE_URL' | 'R2_PUBLIC_URL'>,
  prefix: string,
) => {
  const parsed = URL.parse(url)
  if (!parsed || parsed.search || parsed.hash) return null
  const bases = [config.R2_PUBLIC_URL, `${config.AUTH_BASE_URL}/api/icons`]
  for (const value of bases) {
    if (!value) continue
    const base = new URL(`${value}/`)
    if (parsed.origin !== base.origin || !parsed.pathname.startsWith(base.pathname)) continue
    const key = parsed.pathname.slice(base.pathname.length)
    if (key.startsWith(prefix) && imageKeyPattern.test(key)) return key
  }
  return null
}

// R2 writes are compensated when the database transaction fails. Old versions
// are removed only after the new database pointer has committed.
export const withImageMutations = async <T>(
  bindings: IconBindings | undefined,
  config: Pick<Config, 'AUTH_BASE_URL' | 'R2_PUBLIC_URL'>,
  changes: { icon?: IconChange; banner?: IconChange },
  operation: (
    write: (resource: ImageResource, previous: string | null) => Promise<string | null | undefined>,
  ) => Promise<T>,
) => {
  const icon = await prepareImage(bindings, changes.icon, ICON_SIZE, ICON_SIZE)
  const banner = await prepareImage(bindings, changes.banner, 1200, 600)
  const written: string[] = []
  const obsolete: string[] = []
  const cleanup = async (keys: string[]) => {
    if (!keys.length || !bindings) return
    await bindings.ICONS.delete(keys).catch(() => {
      console.error(JSON.stringify({ event: 'icon.cleanup_failed' }))
    })
  }
  try {
    const result = await operation(async (resource, previous) => {
      const image = resource.kind === 'banners' ? banner : icon
      if (image === undefined) return undefined
      const prefix = await prefixFor(resource)
      const oldKey = previous ? objectKey(previous, config, prefix) : null
      if (oldKey && !bindings) throw new HttpError(503, '画像ストレージの設定が必要です。')
      if (oldKey) obsolete.push(oldKey)
      if (!image || !bindings) return null
      const key = `${prefix}${crypto.randomUUID()}.jpg`
      await bindings.ICONS.put(key, image, {
        httpMetadata: { contentType: 'image/jpeg', cacheControl: 'public, max-age=3600' },
      })
      written.push(key)
      return `${config.R2_PUBLIC_URL ?? `${config.AUTH_BASE_URL}/api/icons`}/${key}`
    })
    await cleanup(obsolete)
    return result
  } catch (error) {
    await cleanup(written)
    throw error
  }
}

export const serveIcon = async (request: Request, bindings?: IconBindings) => {
  const path = new URL(request.url).pathname
  const key = path.slice('/api/icons/'.length)
  if (!imageKeyPattern.test(key)) throw new HttpError(404, '画像が見つかりません。')
  if (!bindings) throw new HttpError(503, '画像ストレージの設定が必要です。')
  const { object, body } =
    request.method === 'HEAD'
      ? { object: await bindings.ICONS.head(key), body: null }
      : await bindings.ICONS.get(key).then((object) => ({ object, body: object?.body ?? null }))
  if (!object) throw new HttpError(404, '画像が見つかりません。')
  const headers = new Headers({
    'Content-Type': 'image/jpeg',
    'Cache-Control': 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    ETag: object.httpEtag,
  })
  if (request.headers.get('if-none-match') === object.httpEtag)
    return new Response(null, { status: 304, headers })
  return new Response(body, { headers })
}
