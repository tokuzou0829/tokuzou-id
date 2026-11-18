import { createFileRoute } from '@tanstack/react-router'
import { SignIn } from '@/components/auth-pages'
export const Route = createFileRoute('/sign-in')({ component: SignIn })
