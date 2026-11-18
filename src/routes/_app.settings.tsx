import { createFileRoute } from '@tanstack/react-router'
import { Settings } from '@/components/admin/settings'
export const Route = createFileRoute('/_app/settings')({ component: Settings })
