import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export const ApplicationArtwork = ({ banner, icon }: { banner?: ReactNode; icon?: ReactNode }) => (
  <div>
    {banner && <div className="relative aspect-2/1 w-full rounded-xl">{banner}</div>}
    {icon && (
      <div
        className={cn('relative size-16 rounded-xl', banner && '-mt-8 ml-4 ring-4 ring-background')}
      >
        {icon}
      </div>
    )}
  </div>
)
