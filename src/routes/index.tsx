import { createFileRoute } from '@tanstack/react-router'
import { Brand, ThemeToggle } from '@/components/common'
import { Button } from '@/components/ui/button'

export const Route = createFileRoute('/')({
  component: () => (
    <div className="min-h-svh">
      <header className="flex items-center justify-between px-6 py-6 sm:px-10">
        <Brand />
        <ThemeToggle />
      </header>
      <main className="mx-auto flex max-w-sm flex-col gap-8 px-6 pt-24">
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
      </main>
    </div>
  ),
})
