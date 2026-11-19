import type { ReactElement } from 'react'
import { Blocks, Camera, ImagePlus, Pencil, Trash2, Upload } from 'lucide-react'
import { ApplicationArtwork } from '../application-artwork'
import { Notice } from '../common'
import { ResourceIcon } from '../resource-icon'
import { useImagePicker, type ImageSelection } from '../use-image-picker'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu'

const ImageEditMenu = ({
  picker,
  align,
  children,
}: {
  picker: ReturnType<typeof useImagePicker>
  align: 'start' | 'end'
  children: ReactElement
}) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
    <DropdownMenuContent align={align}>
      <DropdownMenuItem className="min-h-11" onSelect={picker.choose}>
        <Upload />
        画像をアップロード
      </DropdownMenuItem>
      {picker.image && (
        <DropdownMenuItem className="min-h-11" variant="destructive" onSelect={picker.remove}>
          <Trash2 />
          削除
        </DropdownMenuItem>
      )}
    </DropdownMenuContent>
  </DropdownMenu>
)

export const ApplicationArtworkEditor = ({
  icon,
  banner,
  disabled,
}: {
  icon: ImageSelection
  banner: ImageSelection
  disabled: boolean
}) => {
  const cover = useImagePicker(banner)
  const avatar = useImagePicker(icon)
  return (
    <div className="min-w-0 space-y-2">
      <input {...cover.inputProps} aria-label="バナー画像（任意）" disabled={disabled} />
      <input {...avatar.inputProps} aria-label="アプリのアイコン" disabled={disabled} />
      <ApplicationArtwork
        banner={
          <ImageEditMenu picker={cover} align="end">
            <button
              type="button"
              disabled={disabled}
              aria-label={cover.image ? 'バナー画像を変更' : 'バナー画像を追加'}
              className="group relative flex size-full flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border bg-muted text-sm font-medium text-muted-foreground hover:text-foreground disabled:opacity-60"
            >
              {cover.image ? (
                <>
                  <img
                    src={cover.image}
                    alt="バナー画像のプレビュー"
                    className="size-full object-cover"
                  />
                  <span className="absolute top-2 right-2 inline-flex items-center gap-1.5 rounded-md bg-background/95 px-2 py-1 text-xs text-foreground shadow-sm">
                    <Pencil size={13} />
                    変更
                  </span>
                </>
              ) : (
                <>
                  <ImagePlus size={22} strokeWidth={1.5} />
                  バナー画像を追加
                </>
              )}
            </button>
          </ImageEditMenu>
        }
        icon={
          <ImageEditMenu picker={avatar} align="start">
            <button
              type="button"
              disabled={disabled}
              aria-label={avatar.image ? 'アイコンを変更' : 'アイコンを追加'}
              className="relative block size-full rounded-xl disabled:opacity-60"
            >
              <ResourceIcon
                src={avatar.image}
                alt="アプリのアイコンのプレビュー"
                className="size-full rounded-xl"
              >
                <Blocks size={24} strokeWidth={1.5} />
              </ResourceIcon>
              <span className="absolute -right-1 -bottom-1 grid size-6 place-items-center rounded-full border bg-background text-foreground shadow-sm">
                <Camera size={13} />
              </span>
            </button>
          </ImageEditMenu>
        }
      />
      {cover.error && <Notice error>{cover.error}</Notice>}
      {avatar.error && <Notice error>{avatar.error}</Notice>}
    </div>
  )
}
