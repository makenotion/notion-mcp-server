import { randomUUID } from 'node:crypto'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { MemorySessionEventStore } from 'mcp-session-map'
import { describe, expect, it } from 'vitest'

import {
  hashSessionOwnerToken,
  NOTION_TOKEN_HEADER,
  verifyPassthroughSessionOwner,
} from '../src/openapi-mcp-server/mcp/token'

describe('Streamable HTTP session eventStore resumability & passthrough tenant isolation', () => {
  it('stores and replays missed SSE JSON-RPC events after Last-Event-ID within a session without cross-session store leakage', async () => {
    const storeA = new MemorySessionEventStore()
    const storeB = new MemorySessionEventStore()

    const transportA = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      eventStore: storeA,
    })
    expect(transportA).toBeDefined()

    const firstId = await storeA.storeEvent('stream-a', {
      jsonrpc: '2.0',
      method: 'notifications/message',
      params: { seq: 1 },
    })
    const secondId = await storeA.storeEvent('stream-a', {
      jsonrpc: '2.0',
      method: 'notifications/message',
      params: { seq: 2 },
    })

    const replayed: Array<{ eventId: string; seq: unknown }> = []
    const streamId = await storeA.replayEventsAfter(firstId, {
      send: async (eventId, message) => {
        replayed.push({ eventId, seq: (message.params as { seq?: unknown })?.seq })
      },
    })

    expect(streamId).toBe('stream-a')
    expect(replayed).toEqual([{ eventId: secondId, seq: 2 }])

    const leaked: unknown[] = []
    await storeB.replayEventsAfter(firstId, {
      send: async (_id, msg) => {
        leaked.push(msg)
      },
    })
    expect(leaked).toEqual([])
  })

  it('enforces constant-time Notion credential ownership on follow-up POST, GET (Last-Event-ID replay), and DELETE requests when token passthrough is enabled', () => {
    const tenantAToken = 'ntn_tenant_a_secret_123456'
    const tenantBToken = 'ntn_tenant_b_secret_654321'
    const ownerHashA = hashSessionOwnerToken(tenantAToken)

    // Matching tenant credential succeeds
    expect(
      verifyPassthroughSessionOwner(
        ownerHashA,
        { [NOTION_TOKEN_HEADER]: tenantAToken },
        { allowAuthorizationFallback: false },
      ),
    ).toEqual({ ok: true })

    // Different tenant credential attempting to hijack sessionId / Last-Event-ID is rejected 403
    expect(
      verifyPassthroughSessionOwner(
        ownerHashA,
        { [NOTION_TOKEN_HEADER]: tenantBToken },
        { allowAuthorizationFallback: false },
      ),
    ).toMatchObject({ ok: false, statusCode: 403 })

    // Missing Notion credential on a tenant-owned session is rejected 403
    expect(
      verifyPassthroughSessionOwner(
        ownerHashA,
        {},
        { allowAuthorizationFallback: false },
      ),
    ).toMatchObject({ ok: false, statusCode: 403 })

    // Malformed Notion-Token header is rejected 401
    expect(
      verifyPassthroughSessionOwner(
        ownerHashA,
        { [NOTION_TOKEN_HEADER]: 'bad' },
        { allowAuthorizationFallback: false },
      ),
    ).toMatchObject({ ok: false, statusCode: 401 })

    // Env-fallback session (null owner hash) rejects requests supplying an unrelated tenant token
    expect(
      verifyPassthroughSessionOwner(
        null,
        { [NOTION_TOKEN_HEADER]: tenantAToken },
        { allowAuthorizationFallback: false },
      ),
    ).toMatchObject({ ok: false, statusCode: 403 })
    expect(
      verifyPassthroughSessionOwner(
        null,
        {},
        { allowAuthorizationFallback: false },
      ),
    ).toEqual({ ok: true })
  })
})
