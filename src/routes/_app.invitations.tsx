import { createFileRoute } from '@tanstack/react-router'
import { Invitations } from '@/components/admin/invitations'
export const Route = createFileRoute('/_app/invitations')({ component: Invitations })
