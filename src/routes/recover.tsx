import { createFileRoute } from '@tanstack/react-router'
import { EmailFlow } from '@/components/auth-pages'
export const Route = createFileRoute('/recover')({
  component: () => <EmailFlow purpose="recover" />,
})
