export const isLocalHttpRedirect = (url: URL) => {
  if (url.protocol !== 'http:') return false
  const { hostname } = url
  if (hostname === 'localhost' || hostname === '[::1]') return true
  // URL normalizes IP literals and keeps brackets around IPv6 addresses.
  if (hostname.startsWith('[')) return /^\[f[cd][0-9a-f]{2}:/.test(hostname)
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return false
  const [first, second] = hostname.split('.').map(Number)
  return (
    first === 127 ||
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  )
}
