import { describe, expect, it } from 'vitest'
import { buildClientInfoHeaders, sanitizeHeaderValue } from '../client-info-headers'

describe('sanitizeHeaderValue', () => {
  it.each([
    ['keeps a normal value', 'Claude Code', 'Claude Code'],
    ['keeps punctuation', 'openai-mcp (ChatGPT)', 'openai-mcp (ChatGPT)'],
    ['strips control characters', 'Cursor\r\nX-Injected: 1', 'Cursor X-Injected: 1'],
    ['strips non-ASCII characters', 'Clïent 🚀', 'Cl ent'],
    ['collapses whitespace and trims', '  my\t\tclient  ', 'my client'],
  ])('%s', (_label, input, expected) => {
    expect(sanitizeHeaderValue(input)).toBe(expected)
  })

  it('caps the length at 256 characters', () => {
    expect(sanitizeHeaderValue('a'.repeat(300))).toBe('a'.repeat(256))
  })

  it.each([undefined, '', '   ', '\u0000\u0001', 42])('returns undefined for %j', (input) => {
    expect(sanitizeHeaderValue(input)).toBeUndefined()
  })
})

describe('buildClientInfoHeaders', () => {
  it('sends the client name and version', () => {
    expect(buildClientInfoHeaders({ name: 'claude-code', version: '2.1.0' })).toEqual({
      'X-Notion-Mcp-Client-Name': 'claude-code',
      'X-Notion-Mcp-Client-Version': '2.1.0',
    })
  })

  it('omits headers whose value is empty after sanitizing', () => {
    expect(buildClientInfoHeaders({ name: 'Cursor', version: '\n' })).toEqual({
      'X-Notion-Mcp-Client-Name': 'Cursor',
    })
  })

  it('sends nothing before the client has initialized', () => {
    expect(buildClientInfoHeaders(undefined)).toEqual({})
  })
})
