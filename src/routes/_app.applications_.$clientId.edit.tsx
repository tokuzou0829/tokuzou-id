import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { ApplicationEditor } from '@/components/admin/application-editor'

export const Route = createFileRoute('/_app/applications_/$clientId/edit')({
  validateSearch: z.object({ view: z.enum(['all', 'mine']).optional() }),
  component: () => (
    <ApplicationEditor clientId={Route.useParams().clientId} view={Route.useSearch().view} />
  ),
})
