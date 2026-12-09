import { expect, it } from 'vitest'
import { isLocalHttpRedirect } from '../src/server/redirect-uri'

it.each([
  'localhost',
  '127.0.0.1',
  '127.0.0.2',
  '10.1.2.3',
  '172.16.0.1',
  '172.31.255.254',
  '192.168.1.20',
  '[::1]',
  '[fc00::1]',
  '[FD12:3456::1]',
])('allows HTTP callbacks on %s', (host) => {
  expect(isLocalHttpRedirect(new URL(`http://${host}:3000/auth/callback`))).toBe(true)
})

it.each([
  'http://localhost.example.org',
  'http://localhost@evil.example',
  'http://192.168.0.1.example.org',
  'http://10.example.org',
  'http://172.15.255.255',
  'http://172.32.0.1',
  'http://192.169.0.1',
  'http://169.254.169.254',
  'http://0.0.0.0',
  'http://8.8.8.8',
  'http://[::]',
  'http://[2001:db8::1]',
  'ftp://localhost',
])('does not grant the local HTTP exception to %s', (uri) => {
  expect(isLocalHttpRedirect(new URL(uri))).toBe(false)
})
