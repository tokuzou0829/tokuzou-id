import { describe, expect, it } from 'vitest'
import { passkeyName } from '../src/server/passkey-name'

describe('passkey authenticator names', () => {
  it.each([
    ['ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4', 'Google Password Manager'],
    ['bada5566-a7aa-401f-bd96-45619a55120d', '1Password'],
    ['fbfc3007-154e-4ecc-8c0b-6e020557d7bd', 'Apple Passwords'],
    ['d7781e5d-e353-46aa-afe2-3ca49f13332a', 'YubiKey 5 Series with NFC'],
  ])('names %s after its authenticator', (aaguid, expected) => {
    expect(passkeyName(aaguid)).toBe(expected)
    expect(passkeyName(aaguid.toUpperCase())).toBe(expected)
  })

  it.each([undefined, '', '00000000-0000-0000-0000-000000000000', '__proto__', 'unknown'])(
    'uses a generic name when the authenticator cannot be identified (%s)',
    (aaguid) => {
      expect(passkeyName(aaguid)).toBe('パスキー')
    },
  )
})
