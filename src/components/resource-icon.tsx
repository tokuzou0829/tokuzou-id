import { useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export const ResourceIcon = ({
  src,
  alt = '',
  className,
  children,
}: {
  src?: string | null
  alt?: string
  className?: string
  children: ReactNode
}) => {
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <span
      className={cn(
        'inline-flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-secondary text-primary',
        className,
      )}
    >
      {src && src !== failed ? (
        <img
          src={src}
          alt={alt}
          className="size-full object-cover"
          onError={() => setFailed(src)}
        />
      ) : (
        children
      )}
    </span>
  )
}
