import { Blocks } from 'lucide-react'
import type { ApplicationProfile } from '@/lib/contracts'
import { ApplicationLink } from './application-link'
import { ResourceIcon } from './resource-icon'

export const ApplicationCard = ({
  app,
  heading: Heading = 'h2',
}: {
  app: ApplicationProfile
  heading?: 'h2' | 'h3'
}) => (
  <article className="surface flex min-w-0 flex-col overflow-hidden border">
    {app.banner && (
      <img src={app.banner} alt="" loading="lazy" className="aspect-2/1 w-full object-cover" />
    )}
    <div className="flex flex-1 flex-col items-start gap-4 p-5">
      <div className="flex w-full items-center gap-3">
        <ResourceIcon src={app.icon}>
          <Blocks size={20} />
        </ResourceIcon>
        <Heading className="min-w-0 break-words font-medium">{app.name ?? '名称未設定'}</Heading>
      </div>
      {app.description && (
        <p className="w-full whitespace-pre-line break-words text-sm leading-relaxed text-muted-foreground">
          {app.description}
        </p>
      )}
      {app.publicUrl && (
        <div className="mt-auto max-w-full">
          <ApplicationLink url={app.publicUrl} />
        </div>
      )}
    </div>
  </article>
)
