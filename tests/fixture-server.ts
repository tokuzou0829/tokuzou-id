// Development-only fixture: in-memory PostgreSQL, local mailbox and Neon-compatible WS proxy.
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { WebSocketServer } from 'ws'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { createTestDatabase, testConfig } from './database'
import { getPlatformProxy } from 'wrangler'
import type { IconBindings } from '../src/server/icons'
import { handleApi } from '../src/server/api'

const platform = await getPlatformProxy<IconBindings>({
  configPath: 'tests/wrangler.icons.jsonc',
  persist: false,
  remoteBindings: false,
  envFiles: [],
})
const database = await createTestDatabase()
const mailbox: { to: string; text: string; subject: string }[] = []
const server = createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(incoming.url ?? '/', testConfig.AUTH_BASE_URL)
    if (url.pathname === '/__test/icon') {
      outgoing.setHeader('content-type', 'image/png')
      outgoing.end(await readFile(new URL('./fixtures/icon-stripes.png', import.meta.url)))
      return
    }
    if (url.pathname === '/__test/ready') {
      outgoing.end('ready')
      return
    }
    if (url.pathname === '/__test/db-stats') {
      outgoing.setHeader('content-type', 'application/json')
      outgoing.end(JSON.stringify(postgres.getStats()))
      return
    }
    if (url.pathname === '/__test/reset' && incoming.method === 'POST') {
      await database.reset()
      const icons = await platform.env.ICONS.list()
      if (icons.objects.length)
        await platform.env.ICONS.delete(icons.objects.map((object) => object.key))
      mailbox.splice(0)
      outgoing.end('ok')
      return
    }
    if (url.pathname === '/__test/clear-throttle' && incoming.method === 'POST') {
      await database.pg.exec('TRUNCATE identity_rate_limit')
      outgoing.end('ok')
      return
    }
    if (url.pathname === '/__test/mail' && incoming.method === 'GET') {
      outgoing.setHeader('content-type', 'application/json')
      outgoing.end(
        JSON.stringify(mailbox.filter((mail) => mail.to === url.searchParams.get('email'))),
      )
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of incoming) chunks.push(Buffer.from(chunk))
    const headers = new Headers()
    for (const [name, value] of Object.entries(incoming.headers))
      if (value) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
    const request = new Request(url, {
      method: incoming.method,
      headers,
      ...(!['GET', 'HEAD'].includes(incoming.method ?? 'GET')
        ? { body: Buffer.concat(chunks) }
        : {}),
    })
    const response = await handleApi(
      request,
      database.db,
      testConfig,
      async (mail) => {
        mailbox.push(mail)
      },
      platform.env,
    )
    outgoing.statusCode = response.status
    response.headers.forEach((value, name) => {
      if (name !== 'set-cookie') outgoing.setHeader(name, value)
    })
    outgoing.setHeader('set-cookie', response.headers.getSetCookie())
    outgoing.end(Buffer.from(await response.arrayBuffer()))
  } catch (error) {
    console.error(error)
    outgoing.statusCode = 500
    outgoing.end('fixture failed')
  }
})
const postgres = new PGLiteSocketServer({
  db: database.pg,
  host: '127.0.0.1',
  port: 4444,
  maxConnections: 10,
})
await postgres.start()
const sockets = new WebSocketServer({ host: '127.0.0.1', port: 4445 })
sockets.on('connection', (websocket) => {
  const socket = connect(4444, '127.0.0.1')
  websocket.on('message', (bytes) => {
    const frame = Buffer.from(bytes as Buffer)
    // Match PostgreSQL's Terminate packet so PGlite releases the TCP session.
    if (frame.length === 5 && frame[0] === 0x58 && frame.readInt32BE(1) === 4) socket.end(frame)
    else socket.write(frame)
  })
  socket.on('data', (bytes) => {
    if (websocket.readyState === websocket.OPEN) websocket.send(bytes)
  })
  socket.on('close', () => websocket.close(1000))
  socket.on('error', () => websocket.close(1011))
  websocket.on('close', () => socket.destroy())
  websocket.on('error', () => socket.destroy())
})
server.listen(4443, '127.0.0.1', () =>
  console.log('Local identity fixture ready on 127.0.0.1:4443'),
)
const close = () => {
  const httpClosed = new Promise<void>((resolve) => server.close(() => resolve()))
  for (const websocket of sockets.clients) websocket.close(1000)
  const socketsClosed = new Promise<void>((resolve) => sockets.close(() => resolve()))
  void Promise.all([httpClosed, socketsClosed])
    .then(() => postgres.stop())
    .then(() => database.pg.close())
    .then(() => platform.dispose())
    .then(() => process.exit(0))
    .catch(() => {
      console.error('Local identity fixture shutdown failed.')
      process.exit(1)
    })
}
process.on('SIGTERM', close)
process.on('SIGINT', close)
