import { createFileRoute } from '@tanstack/react-router'
import { Activity } from '@/components/admin/activity'
export const Route = createFileRoute('/_app/activity')({ component: Activity })
