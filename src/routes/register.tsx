import { createFileRoute } from '@tanstack/react-router'
import { EmailFlow } from '@/components/auth-pages'
export const Route = createFileRoute('/register')({
  component: () => <EmailFlow purpose="register" />,
})
