import { useId } from 'react'
import { ImagePlus } from 'lucide-react'
import { useImagePicker, type ImageSelection } from './use-image-picker'
import { ResourceIcon } from './resource-icon'
import { Notice } from './common'
import { Button } from './ui/button'
import { Label } from './ui/label'

export const IconPicker = ({
  disabled,
  label,
  ...selection
}: ImageSelection & {
  disabled?: boolean
  label: string
}) => {
  const id = useId()
  const picker = useImagePicker(selection)
  return (
    <div className="field">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex flex-wrap items-center gap-4">
        <ResourceIcon src={picker.image} alt={`${label}のプレビュー`} className="size-20">
          <ImagePlus className="size-6" strokeWidth={1.5} />
        </ResourceIcon>
        <input {...picker.inputProps} id={id} disabled={disabled} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={disabled} onClick={picker.choose}>
            {picker.image ? '画像を変更' : '画像を選択'}
          </Button>
          {(picker.image || selection.value) && (
            <Button type="button" variant="ghost" disabled={disabled} onClick={picker.remove}>
              画像を削除
            </Button>
          )}
        </div>
      </div>
      {picker.error && <Notice error>{picker.error}</Notice>}
    </div>
  )
}
