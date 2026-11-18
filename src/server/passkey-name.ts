import metadata from './data/passkey-authenticator-names.json'

// Display labels only. AAGUIDs without attestation do not establish authenticator trust.
const names = new Map(Object.entries(metadata.names))

export const passkeyName = (aaguid?: string) => names.get(aaguid?.toLowerCase() ?? '') ?? 'パスキー'
