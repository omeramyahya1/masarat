// Replaces apps/api/src/services/redis.ts: one app on one machine has nothing to share, so Redis's
// short-lived values (upload staging tokens, the rate-limit windows, the dashboard cache) are kept
// in memory with their expiry. The export queue, the one Lua user, has its own override.
interface Entry {
  value: string
  expiresAt: number | null
}

class MemoryRedis {
  private entries = new Map<string, Entry>()

  constructor() {
    // Expired values are dropped as they're read, and swept now and then
    setInterval(() => {
      const now = Date.now()
      for (const [key, entry] of this.entries) {
        if (entry.expiresAt !== null && entry.expiresAt <= now) this.entries.delete(key)
      }
    }, 60_000).unref()
  }

  private live(key: string): Entry | null {
    const entry = this.entries.get(key)
    if (!entry) return null
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      this.entries.delete(key)
      return null
    }
    return entry
  }

  async get(key: string): Promise<string | null> {
    return this.live(key)?.value ?? null
  }

  // set(key, value) or set(key, value, 'EX', seconds)
  async set(key: string, value: string, mode?: string, ttl?: number | string): Promise<'OK'> {
    const seconds = mode?.toUpperCase() === 'EX' ? Number(ttl) : null
    this.entries.set(key, { value, expiresAt: seconds ? Date.now() + seconds * 1000 : null })
    return 'OK'
  }

  async del(...keys: string[]): Promise<number> {
    let removed = 0
    for (const key of keys) if (this.live(key) && this.entries.delete(key)) removed++
    return removed
  }

  async exists(key: string): Promise<boolean> {
    return this.live(key) !== null
  }

  async incr(key: string): Promise<number> {
    const entry = this.live(key)
    const next = Number(entry?.value ?? 0) + 1
    this.entries.set(key, { value: String(next), expiresAt: entry?.expiresAt ?? null })
    return next
  }

  async expire(key: string, seconds: number): Promise<number> {
    const entry = this.live(key)
    if (!entry) return 0
    entry.expiresAt = Date.now() + seconds * 1000
    return 1
  }

  async send(command: string, args: string[]): Promise<unknown> {
    if (command === 'PING') return 'PONG'
    throw new Error(`The desktop's memory store has no ${command} (args: ${args.length})`)
  }
}

let client: MemoryRedis | null = null

export function getRedis(): MemoryRedis {
  client ??= new MemoryRedis()
  return client
}

// Kept for the callers' signature: memory always answers at once
export async function withTimeout<T>(call: Promise<T>, ms = 500): Promise<T> {
  void ms
  return call
}

export function closeRedis(): void {
  client = null
}
