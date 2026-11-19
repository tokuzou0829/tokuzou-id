import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { ICON_INPUT_TYPES, MAX_ICON_BYTES } from '@/lib/icons'

export type ImageSelection = {
  current?: string | null
  value: File | null | undefined
  onChange: (value: File | null | undefined) => void
}

export const useImagePicker = ({ current, value, onChange }: ImageSelection) => {
  const input = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!value) {
      setPreview(null)
      return
    }
    const url = URL.createObjectURL(value)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [value])
  return {
    image: value === undefined ? current : value === null ? null : preview,
    error,
    choose: () => input.current?.click(),
    remove: () => {
      setError('')
      onChange(null)
    },
    inputProps: {
      ref: input,
      type: 'file',
      accept: ICON_INPUT_TYPES.join(','),
      tabIndex: -1,
      className: 'sr-only',
      onChange: (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        if (file.size > MAX_ICON_BYTES) {
          setError('画像は10MB以内で選んでください。')
          return
        }
        if (!(ICON_INPUT_TYPES as readonly string[]).includes(file.type)) {
          setError('JPEG・PNG・WebP・GIF・AVIFの画像を選んでください。')
          return
        }
        setError('')
        onChange(file)
      },
    },
  }
}
