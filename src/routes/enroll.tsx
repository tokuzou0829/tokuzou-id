import { createFileRoute } from '@tanstack/react-router'
import { Enroll } from '@/components/auth-pages'
export const Route = createFileRoute('/enroll')({ component: Enroll })
