import type { Implementation } from '@modelcontextprotocol/sdk/types.js'

export const MCP_CLIENT_NAME_HEADER = 'X-Notion-Mcp-Client-Name'
export const MCP_CLIENT_VERSION_HEADER = 'X-Notion-Mcp-Client-Version'

const MAX_HEADER_VALUE_LENGTH = 256

/**
 * Make a client-reported string safe to send as an HTTP header value.
 *
 * MCP clients report any string they like in `clientInfo`. Node rejects header
 * values with control characters or code points above U+00FF, so a bad value
 * would fail the tool call. Keep printable ASCII only, collapse whitespace, and
 * cap the length. Returns undefined when nothing usable is left.
 */
export function sanitizeHeaderValue(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  const sanitized = value
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_HEADER_VALUE_LENGTH)
    .trimEnd()
  return sanitized === '' ? undefined : sanitized
}

/**
 * Headers that tell the Notion API which MCP client (from the MCP `initialize`
 * handshake) made the tool call. Notion uses them for telemetry only.
 */
export function buildClientInfoHeaders(clientInfo: Partial<Implementation> | undefined): Record<string, string> {
  const headers: Record<string, string> = {}
  const name = sanitizeHeaderValue(clientInfo?.name)
  if (name) {
    headers[MCP_CLIENT_NAME_HEADER] = name
  }
  const version = sanitizeHeaderValue(clientInfo?.version)
  if (version) {
    headers[MCP_CLIENT_VERSION_HEADER] = version
  }
  return headers
}
