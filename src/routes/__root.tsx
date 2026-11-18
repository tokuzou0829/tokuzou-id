import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router'
import css from '../styles.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Tokuzou ID' },
    ],
    links: [{ rel: 'stylesheet', href: css }],
  }),
  component: () => (
    <html lang="ja" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script
          dangerouslySetInnerHTML={{
            __html: `try{document.documentElement.classList.toggle('dark',localStorage.theme==='dark'||(!localStorage.theme&&matchMedia('(prefers-color-scheme: dark)').matches))}catch{}`,
          }}
        />
      </head>
      <body>
        <Outlet />
        <Scripts />
      </body>
    </html>
  ),
  notFoundComponent: () => (
    <main className="mx-auto max-w-lg p-12">
      <h1>ページが見つかりません</h1>
      <a href="/">ホームに戻る</a>
    </main>
  ),
  errorComponent: () => (
    <main className="mx-auto max-w-lg p-12">
      <h1>読み込みに失敗しました</h1>
      <p>時間をおいて再度お試しください。</p>
      <a href="/">ホームに戻る</a>
    </main>
  ),
})
