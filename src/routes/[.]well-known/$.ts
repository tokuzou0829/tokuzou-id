import { createFileRoute } from '@tanstack/react-router'
import { workerApi } from '@/server/worker-api'

export const Route = createFileRoute('/.well-known/$')({
  server: {
    handlers: {
      GET: ({ request }) => workerApi(request),
      OPTIONS: ({ request }) => workerApi(request),
    },
  },
})
