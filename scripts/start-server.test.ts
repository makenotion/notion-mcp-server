import { spawn, type ChildProcess } from 'node:child_process'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import express from 'express'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { startTestServer, stopTestServer } from '../src/openapi-mcp-server/client/__tests__/test-server'

const AUTH_TOKEN = 'test-auth-token'
const PAGE_ID = 'b55c9c91-384d-452b-81db-d1ef79372b75'
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

async function getFreePort(): Promise<number> {
  const { server } = await startTestServer(express())
  const { port } = server.address() as AddressInfo
  await stopTestServer(server)
  return port
}

describe('HTTP transport request bodies', () => {
  let notionApi: Server
  let mcpServer: ChildProcess
  let mcpUrl: string
  let receivedBody: any

  beforeAll(async () => {
    const app = express()
    app.use(express.json({ limit: '4mb' }))
    app.patch('/v1/pages/:pageId/markdown', (req, res) => {
      receivedBody = req.body
      res.json({ object: 'page_markdown' })
    })
    const started = await startTestServer(app)
    notionApi = started.server

    const port = await getFreePort()
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      BASE_URL: started.baseUrl,
      OPENAPI_MCP_HEADERS: JSON.stringify({ Authorization: 'Bearer ntn_test' }),
    }
    // With NOTION_TOKEN set, the server calls the real Notion API at startup.
    delete env.NOTION_TOKEN
    mcpServer = spawn(
      process.execPath,
      ['--import', 'tsx', 'scripts/start-server.ts', '--transport', 'http', '--port', `${port}`, '--auth-token', AUTH_TOKEN],
      { cwd: repoRoot, env, stdio: 'ignore' },
    )
    mcpUrl = `http://127.0.0.1:${port}/mcp`

    await vi.waitFor(
      async () => {
        const response = await fetch(`http://127.0.0.1:${port}/health`)
        expect(response.status).toBe(200)
      },
      { timeout: 20_000, interval: 100 },
    )
  }, 30_000)

  afterAll(async () => {
    mcpServer?.kill()
    await stopTestServer(notionApi)
  })

  it('forwards tool calls larger than the 100kb Express default', async () => {
    const newContent = 'a'.repeat(400 * 1024)
    const client = new Client({ name: 'test-client', version: '1.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(mcpUrl), {
        requestInit: { headers: { Authorization: `Bearer ${AUTH_TOKEN}` } },
      }),
    )

    try {
      const result = await client.callTool({
        name: 'API-update-page-markdown',
        arguments: { page_id: PAGE_ID, type: 'replace_content', replace_content: { new_str: newContent } },
      })

      expect(result.content).toEqual([{ type: 'text', text: JSON.stringify({ object: 'page_markdown' }) }])
      expect(receivedBody.replace_content.new_str).toHaveLength(newContent.length)
    } finally {
      await client.close()
    }
  })

  it('rejects unauthenticated requests before parsing the body', async () => {
    const response = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{ not json',
    })

    expect(response.status).toBe(401)
  })
})
