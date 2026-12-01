// What the export routes share (the government's data exports, the platform admin's statements)
import { exportContentType } from '../services/exports'
import { contentDisposition } from './files'

// An export id as the queue makes them (24 hex characters), or null
export const exportId = (raw: string): string | null => (/^[0-9a-f]{24}$/.test(raw) ? raw : null)

// A finished export's file, streamed from the bucket
export const download = (name: string, body: ReadableStream<Uint8Array>, rows: object): Response =>
  new Response(body, {
    headers: {
      'Content-Type': exportContentType(name),
      'Content-Disposition': contentDisposition('attachment', name),
      // Rows written per dataset, for the dialog's summary
      'X-Export-Rows': JSON.stringify(rows),
      'Cache-Control': 'private, no-store'
    }
  })
