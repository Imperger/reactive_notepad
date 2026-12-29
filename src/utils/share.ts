import type { ReactiveDoc } from '../types/reactive'
import { uid } from './ids'

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/')
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

async function compressBytes(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream('deflate-raw')
  const writer = stream.writable.getWriter()
  writer.write(bytes as unknown as BufferSource)
  writer.close()
  const buf = await new Response(stream.readable).arrayBuffer()
  return new Uint8Array(buf)
}

async function decompressBytes(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new DecompressionStream('deflate-raw')
  const writer = stream.writable.getWriter()
  writer.write(bytes as unknown as BufferSource)
  writer.close()
  const buf = await new Response(stream.readable).arrayBuffer()
  return new Uint8Array(buf)
}

export async function encodeShareDoc(doc: ReactiveDoc): Promise<string> {
  const payload = {
    title: String(doc.title || ''),
    html: String(doc.html || ''),
    tokens: doc.tokens && typeof doc.tokens === 'object' ? doc.tokens : {}
  }
  const rawBytes = new TextEncoder().encode(JSON.stringify(payload))
  if (typeof CompressionStream === 'function') {
    const compressed = await compressBytes(rawBytes)
    return `z.${bytesToBase64Url(compressed)}`
  }
  return `b.${bytesToBase64Url(rawBytes)}`
}

export async function decodeShareDoc(encoded: string): Promise<ReactiveDoc | null> {
  if (!encoded || typeof encoded !== 'string') return null
  let mode: 'z' | 'b' = 'b'
  let body = encoded
  if (encoded.startsWith('z.') || encoded.startsWith('b.')) {
    mode = encoded[0] as 'z' | 'b'
    body = encoded.slice(2)
  }
  const bytes = base64UrlToBytes(body)
  let rawBytes = bytes
  if (mode === 'z') {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('Browser does not support DecompressionStream')
    }
    rawBytes = await decompressBytes(bytes)
  }
  const json = new TextDecoder().decode(rawBytes)
  const data = JSON.parse(json) as Partial<ReactiveDoc>
  if (!data || typeof data.html !== 'string' || !data.tokens || typeof data.tokens !== 'object') {
    throw new Error('Invalid shared document format')
  }
  return {
    id: uid('doc'),
    title: typeof data.title === 'string' && data.title.trim() ? data.title : 'Shared Document',
    html: data.html,
    tokens: data.tokens
  }
}
