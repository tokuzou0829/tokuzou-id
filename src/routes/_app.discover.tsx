import { createFileRoute } from '@tanstack/react-router'
import { Compass } from 'lucide-react'
import { DiscoverSchema } from '@/lib/contracts'
import { useResource } from '@/lib/use-resource'
import { Empty, Loading, Notice, PageHeader } from '@/components/common'
import { ApplicationCard } from '@/components/application-card'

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
            <ApplicationCard key={app.clientId} app={app} />
          ))}
        </div>
      )}
    </>
  )
}

export const Route = createFileRoute('/_app/discover')({ component: Discover })
