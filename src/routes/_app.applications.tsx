import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Applications } from '@/components/admin/applications'
export const Route = createFileRoute('/_app/applications')({
  validateSearch: z.object({
    view: z.enum(['all', 'mine']).optional(),
    saved: z.boolean().optional(),
  }),
  component: () => <Applications {...Route.useSearch()} />,
})
