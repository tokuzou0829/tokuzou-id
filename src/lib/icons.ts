export const ICON_SIZE = 512
export const MAX_ICON_BYTES = 10 * 1024 * 1024
export const ICON_INPUT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
] as const

export const iconMutationBody = (
  data: unknown,
  file: File | null | undefined,
  banner?: File | null,
) => {
  if (file === undefined && banner === undefined) return data
  const form = new FormData()
  form.set('data', JSON.stringify(data))
  if (file === null) form.set('removeIcon', 'true')
  else if (file) form.set('icon', file)
  if (banner === null) form.set('removeBanner', 'true')
  else if (banner) form.set('banner', banner)
  return form
}
