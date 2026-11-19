import { createFileRoute } from '@tanstack/react-router'
import { Blocks, Compass } from 'lucide-react'
import { DiscoverSchema } from '@/lib/contracts'
import { useResource } from '@/lib/use-resource'
import { Empty, Loading, Notice, PageHeader } from '@/components/common'
import { ResourceIcon } from '@/components/resource-icon'
import { ApplicationLink } from '@/components/application-link'

const Discover = () => {
  const { data, error } = useResource('/discover', DiscoverSchema)
  return (
    <>
      <PageHeader title="みつける" />
      {error ? (
        <Notice error>{error.message}</Notice>
      ) : !data ? (
        <Loading />
      ) : !data.length ? (
        <Empty icon={<Compass />} title="現在、利用できる公開アプリはありません。" />
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {data.map((app) => (
            <article
              key={app.clientId}
              className="surface flex min-w-0 flex-col overflow-hidden border"
            >
              {app.banner && (
                <img
                  src={app.banner}
                  alt=""
                  loading="lazy"
                  className="aspect-2/1 w-full object-cover"
                />
              )}
              <div className="flex flex-1 flex-col items-start gap-4 p-5">
                <div className="flex w-full items-center gap-3">
                  <ResourceIcon src={app.icon}>
                    <Blocks size={20} />
                  </ResourceIcon>
                  <h2 className="min-w-0 break-words font-medium">{app.name ?? '名称未設定'}</h2>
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
          ))}
        </div>
      )}
    </>
  )
}

export const Route = createFileRoute('/_app/discover')({ component: Discover })
