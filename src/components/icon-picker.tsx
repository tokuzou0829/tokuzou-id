import { useEffect, useId, useRef, useState } from 'react'
import { ImagePlus } from 'lucide-react'
import { ICON_INPUT_TYPES, MAX_ICON_BYTES } from '@/lib/icons'
import { ResourceIcon } from './resource-icon'
import { Notice } from './common'
import { Button } from './ui/button'
import { Label } from './ui/label'

export const IconPicker = ({
  current,
  value,
  onChange,
  disabled,
  label,
}: {
  current?: string | null
  value: File | null | undefined
  onChange: (value: File | null | undefined) => void
  disabled?: boolean
  label: string
}) => {
  const id = useId()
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
  const image = value === undefined ? current : value === null ? null : preview
  return (
    <div className="field">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex flex-wrap items-center gap-4">
        <ResourceIcon src={image} alt={`${label}のプレビュー`} className="size-20">
          <ImagePlus className="size-6" strokeWidth={1.5} />
        </ResourceIcon>
        <input
          ref={input}
          id={id}
          type="file"
          tabIndex={-1}
          accept={ICON_INPUT_TYPES.join(',')}
          className="sr-only"
          disabled={disabled}
          onChange={(event) => {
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
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={disabled}
            onClick={() => input.current?.click()}
          >
            {image ? '画像を変更' : '画像を選択'}
          </Button>
          {(image || value) && (
            <Button
              type="button"
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                setError('')
                onChange(null)
              }}
            >
              画像を削除
            </Button>
          )}
        </div>
      </div>
      {error && <Notice error>{error}</Notice>}
    </div>
  )
}
