import { createFileRoute } from '@tanstack/react-router'
import { Roles } from '@/components/admin/roles'
export const Route = createFileRoute('/_app/roles')({ component: Roles })
