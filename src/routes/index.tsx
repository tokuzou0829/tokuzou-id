import { createFileRoute } from '@tanstack/react-router'
import { ApplicationCard } from '@/components/application-card'
import { Brand, ThemeToggle } from '@/components/common'
import { Button } from '@/components/ui/button'
import { DiscoverSchema } from '@/lib/contracts'
import { useResource } from '@/lib/use-resource'

const FeaturedApplications = () => {
  const { data } = useResource('/discover/featured', DiscoverSchema)
  if (!data?.length) return null

  return (
    <section
      aria-labelledby="featured-heading"
      className="home-examples mx-auto mt-16 max-w-5xl border-t pt-8 sm:mt-20"
      onLoadCapture={(event) => {
        if (event.target instanceof HTMLImageElement) event.target.dataset.loaded = 'true'
      }}
    >
      <h2
        id="featured-heading"
        className="text-balance text-center text-2xl font-medium tracking-tight"
      >
        たとえば、こんなことができます
      </h2>
      <p className="mt-2 text-balance text-center leading-relaxed text-muted-foreground">
        アプリのログインからWi-Fiのログインまで、なんでもできる万能です。
      </p>
      <div className="home-example-cards mt-6 flex flex-wrap justify-center gap-5">
        {data.map((app) => (
          <ApplicationCard key={app.clientId} app={app} heading="h3" />
        ))}
      </div>
    </section>
  )
}

export const Route = createFileRoute('/')({
  component: () => (
    <div className="home-page min-h-svh">
      <header className="flex items-center justify-between px-6 py-6 sm:px-10">
        <Brand />
        <ThemeToggle />
      </header>
      <main className="px-6 pb-16 pt-12 sm:px-10 sm:pt-20">
        <div className="mx-auto grid max-w-xs gap-8">
          <h1 className="text-balance text-3xl font-medium leading-relaxed tracking-tight">
            とくぞうのサービスに、かんたんにログイン。
          </h1>
          <div className="grid gap-3">
            <Button asChild className="h-11">
              <a href="/sign-in">ログイン</a>
            </Button>
            <Button asChild variant="secondary" className="h-11">
              <a href="/register">アカウント登録</a>
            </Button>
          </div>
        </div>
        <FeaturedApplications />
      </main>
    </div>
  ),
})
