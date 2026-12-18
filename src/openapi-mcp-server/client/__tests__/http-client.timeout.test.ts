import { describe, it, expect, afterEach } from 'vitest'
import express from 'express'
import type { Server } from 'http'
import type { OpenAPIV3 } from 'openapi-types'
import { HttpClient, HttpClientTimeoutError } from '../http-client'
import { startTestServer, stopTestServer } from './test-server'

/**
 * A Notion API (or proxy) that accepts the request and never finishes the
 * response must not leave the call pending forever.
 */
describe('HttpClient request timeout', () => {
  let server: Server | undefined
  const pending: express.Response[] = []

  afterEach(async () => {
    for (const res of pending.splice(0)) res.destroy()
    await stopTestServer(server)
    server = undefined
  })

  function spec(baseUrl: string): OpenAPIV3.Document {
    return {
      openapi: '3.0.0',
      info: { title: 't', version: '1' },
      servers: [{ url: baseUrl }],
      paths: {
        '/v1/stall': {
          get: { operationId: 'stallOp', responses: { '200': { description: 'ok' } } },
        },
        '/v1/trickle': {
          get: { operationId: 'trickleOp', responses: { '200': { description: 'ok' } } },
        },
      },
    }
  }

  function app() {
    const app = express()
    app.get('/v1/stall', (_req, res) => {
      pending.push(res) // never answers
    })
    app.get('/v1/trickle', (_req, res) => {
      // Headers and a byte every 50ms: the socket is never idle, the body never ends.
      pending.push(res)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      const timer = setInterval(() => res.write(' '), 50)
      res.on('close', () => clearInterval(timer))
    })
    return app
  }

  for (const path of ['/v1/stall', '/v1/trickle'] as const) {
    it(`rejects with HttpClientTimeoutError when ${path} never completes`, async () => {
      let baseUrl: string
      ;({ server, baseUrl } = await startTestServer(app()))
      const s = spec(baseUrl)
      const client = new HttpClient({ baseUrl, timeoutMs: 300 }, s)

      const started = Date.now()
      await expect(client.executeOperation(s.paths![path]!.get as any)).rejects.toBeInstanceOf(
        HttpClientTimeoutError,
      )
      expect(Date.now() - started).toBeLessThan(5000)
    })
  }
})
