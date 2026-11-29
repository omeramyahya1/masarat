// Replaces apps/api/src/services/storage.ts: the objects (trip attachments, finished exports) are
// files under <userData>/storage/objects instead of a bucket, behind the same objectStore.
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { config } from '../../../../api/src/config'
import { addReadinessCheck } from '../../../../api/src/services/health'

export interface StoredObject {
  key: string
  lastModified: Date
}

const root = (): string => resolve(config.storageDir, 'objects')

// The file of a key; a key can't reach outside the store
function pathOf(key: string): string {
  const path = resolve(root(), key)
  if (!path.startsWith(root() + sep)) throw new Error(`Invalid object key ${key}`)
  return path
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

export const objectStore = {
  async put(key: string, bytes: Uint8Array, type: string): Promise<void> {
    void type
    const path = pathOf(key)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, bytes)
  },

  async putFile(key: string, path: string, type: string): Promise<void> {
    void type
    const target = pathOf(key)
    await mkdir(dirname(target), { recursive: true })
    await copyFile(path, target)
  },

  async stream(key: string): Promise<ReadableStream<Uint8Array> | null> {
    const path = pathOf(key)
    if (!(await isFile(path))) return null
    return Readable.toWeb(createReadStream(path)) as unknown as ReadableStream<Uint8Array>
  },

  async exists(key: string): Promise<boolean> {
    return isFile(pathOf(key))
  },

  async delete(keys: readonly string[]): Promise<void> {
    for (const key of keys) await rm(pathOf(key), { force: true })
  },

  async list(prefix: string): Promise<StoredObject[]> {
    const found: StoredObject[] = []
    const walk = async (dir: string): Promise<void> => {
      let names: string[]
      try {
        names = await readdir(dir)
      } catch {
        return
      }
      for (const name of names) {
        const path = join(dir, name)
        const info = await stat(path)
        if (info.isDirectory()) await walk(path)
        else {
          const key = relative(root(), path).split(sep).join('/')
          if (key.startsWith(prefix)) found.push({ key, lastModified: info.mtime })
        }
      }
    }
    await walk(root())
    return found.sort((a, b) => a.key.localeCompare(b.key))
  }
}

addReadinessCheck('storage', async () => {
  await mkdir(root(), { recursive: true })
})
