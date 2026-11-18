import { createFileRoute } from '@tanstack/react-router'
import { Consent } from '@/components/auth-pages'
export const Route = createFileRoute('/consent')({ component: Consent })
