import { createFileRoute } from '@tanstack/react-router'
import { AccessDenied } from '@/components/auth-pages'

export const Route = createFileRoute('/access-denied')({ component: AccessDenied })
