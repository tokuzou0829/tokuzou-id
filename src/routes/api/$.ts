import { createFileRoute } from '@tanstack/react-router'
import { workerApi } from '@/server/worker-api'

export const Route = createFileRoute('/api/$')({
  server: {
    handlers: {
      HEAD: ({ request }) => workerApi(request),
      GET: ({ request }) => workerApi(request),
      POST: ({ request }) => workerApi(request),
      OPTIONS: ({ request }) => workerApi(request),
    },
  },
})
