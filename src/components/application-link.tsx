import { ExternalLink } from 'lucide-react'

export const ApplicationLink = ({ url }: { url: string }) => (
  <a
    href={url}
    target="_blank"
    rel="noopener noreferrer"
    className="inline-flex max-w-full items-center gap-1.5 rounded-sm text-sm underline underline-offset-4"
  >
    <span className="truncate">{new URL(url).host}</span>
    <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
    <span className="sr-only">を新しいタブで開く</span>
  </a>
)
