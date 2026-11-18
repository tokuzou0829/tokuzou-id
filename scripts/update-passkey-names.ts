import { writeFile } from 'node:fs/promises'
import { z } from 'zod'
import snapshot from '../src/server/data/passkey-authenticator-names.json'

const MetadataSchema = z
  .object({ no: z.number().int().nonnegative() })
  .catchall(z.object({ friendlyNames: z.record(z.string(), z.string()) }))

const update = async () => {
  const url = new URL('https://c-mds.fidoalliance.org/')
  url.searchParams.set('localCopySerial', String(snapshot.metadataSerial))
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (response.status === 304) {
    console.log('Passkey authenticator names are up to date.')
    return
  }
  if (!response.ok) throw new Error(`C-MDS returned HTTP ${response.status}.`)
  const { no, ...entries } = MetadataSchema.parse(await response.json())
  if (no < snapshot.metadataSerial || !Object.keys(entries).length)
    throw new Error('C-MDS returned an older or empty snapshot.')
  // Keep the bundled community fallback; that upstream list is being retired.
  const names = new Map(Object.entries(snapshot.names))
  for (const [aaguid, { friendlyNames }] of Object.entries(entries)) {
    const name = friendlyNames['ja-JP'] || friendlyNames.ja || friendlyNames['en-US']
    if (z.guid().safeParse(aaguid).success && name?.trim()) names.set(aaguid, name.trim())
  }
  names.delete('00000000-0000-0000-0000-000000000000')
  await writeFile(
    new URL('../src/server/data/passkey-authenticator-names.json', import.meta.url),
    `${JSON.stringify(
      {
        ...snapshot,
        metadataSerial: no,
        updatedAt: new Date().toISOString().slice(0, 10),
        names: Object.fromEntries([...names].sort(([left], [right]) => left.localeCompare(right))),
      },
      null,
      2,
    )}\n`,
  )
  console.log(`Updated ${names.size} passkey authenticator names (C-MDS serial ${no}).`)
}

await update().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
