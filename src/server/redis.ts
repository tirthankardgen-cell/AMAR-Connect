import Redis from 'ioredis';

type Entry = { value: string; expiresAt: number };
type Store = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(...keys: string[]): Promise<void>;
  incr(key: string): Promise<number>;
};

const MAX_MEMORY_ENTRIES = 512;
const memory = new Map<string, Entry>();
const counters = new Map<string, number>();

function trimMemory(now: number) {
  for (const [k, entry] of memory) {
    if (entry.expiresAt <= now) memory.delete(k);
  }
  while (memory.size > MAX_MEMORY_ENTRIES) {
    const oldest = memory.keys().next().value;
    if (oldest === undefined) break;
    memory.delete(oldest);
  }
}

export function createMemoryStore(): Store {
  const store = new Map<string, Entry>();
  const versions = new Map<string, number>();
  return {
    async get(key) {
      const counter = versions.get(key);
      if (counter !== undefined) return String(counter);
      const entry = store.get(key);
      if (!entry) return null;
      if (entry.expiresAt <= Date.now()) {
        store.delete(key);
        return null;
      }
      store.delete(key);
      store.set(key, entry);
      return entry.value;
    },
    async set(key, value, ttlSeconds) {
      if (ttlSeconds <= 0) return;
      versions.delete(key);
      const now = Date.now();
      for (const [k, entry] of store) if (entry.expiresAt <= now) store.delete(k);
      while (store.size >= MAX_MEMORY_ENTRIES) {
        const oldest = store.keys().next().value;
        if (oldest === undefined) break;
        store.delete(oldest);
      }
      store.set(key, { value, expiresAt: now + ttlSeconds * 1000 });
    },
    async del(...keys) {
      for (const key of keys) {
        store.delete(key);
        versions.delete(key);
      }
    },
    async incr(key) {
      const next = (versions.get(key) ?? 0) + 1;
      versions.set(key, next);
      return next;
    },
  };
}

const defaultMemory: Store = {
  async get(key) {
    const counter = counters.get(key);
    if (counter !== undefined) return String(counter);
    const entry = memory.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      memory.delete(key);
      return null;
    }
    memory.delete(key);
    memory.set(key, entry);
    return entry.value;
  },
  async set(key, value, ttlSeconds) {
    if (ttlSeconds <= 0) return;
    counters.delete(key);
    const now = Date.now();
    trimMemory(now);
    memory.set(key, { value, expiresAt: now + ttlSeconds * 1000 });
  },
  async del(...keys) {
    for (const key of keys) {
      memory.delete(key);
      counters.delete(key);
    }
  },
  async incr(key) {
    const next = (counters.get(key) ?? 0) + 1;
    counters.set(key, next);
    return next;
  },
};

function upstashConfig(env = process.env) {
  const url = (env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '').trim().replace(/\/+$/, '');
  const token = (env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '').trim();
  return url && token ? { url, token } : null;
}

async function upstashCommand<T>(
  config: { url: string; token: string },
  command: (string | number)[],
): Promise<T | null> {
  const response = await fetch(config.url, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + config.token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
    cache: 'no-store',
    signal: AbortSignal.timeout(1800),
  });
  if (!response.ok) throw new Error('Redis REST HTTP ' + response.status);
  const body = (await response.json()) as { result?: T; error?: string };
  if (body.error) throw new Error(body.error);
  return body.result ?? null;
}

let tcpClient: Redis | null | undefined;
function redisClient(env = process.env): Redis | null {
  if (tcpClient !== undefined) return tcpClient;
  const url = (env.REDIS_URL || env.KV_URL || '').trim();
  if (!url || !/^rediss?:\/\//i.test(url)) {
    tcpClient = null;
    return null;
  }
  const client = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 1800,
    commandTimeout: 1800,
    enableOfflineQueue: false,
  });
  client.on('error', () => {
    /* Fall back cleanly to memory/Firestore when Redis is unreachable. */
  });
  tcpClient = client;
  return client;
}

function activeStore(): Store {
  const rest = upstashConfig();
  if (rest) {
    return {
      async get(key) {
        return upstashCommand<string>(rest, ['GET', key]);
      },
      async set(key, value, ttlSeconds) {
        if (ttlSeconds <= 0) return;
        await upstashCommand(rest, ['SET', key, value, 'EX', Math.ceil(ttlSeconds)]);
      },
      async del(...keys) {
        if (keys.length) await upstashCommand(rest, ['DEL', ...keys]);
      },
      async incr(key) {
        return (await upstashCommand<number>(rest, ['INCR', key])) ?? 1;
      },
    };
  }
  const client = redisClient();
  if (client) {
    return {
      async get(key) {
        if (client.status === 'wait') await client.connect();
        return client.get(key);
      },
      async set(key, value, ttlSeconds) {
        if (ttlSeconds <= 0) return;
        if (client.status === 'wait') await client.connect();
        await client.set(key, value, 'EX', Math.ceil(ttlSeconds));
      },
      async del(...keys) {
        if (!keys.length) return;
        if (client.status === 'wait') await client.connect();
        await client.del(...keys);
      },
      async incr(key) {
        if (client.status === 'wait') await client.connect();
        return client.incr(key);
      },
    };
  }
  return defaultMemory;
}

export function cachePrefix(env = process.env) {
  const project = env.STAFF_FIREBASE_PROJECT_ID || 'local';
  const database = env.STAFF_FIRESTORE_DATABASE_ID || '(default)';
  return `amar:v1:${project}:${database}`;
}

export async function cacheVersion(scope: string, store: Store = activeStore()): Promise<number> {
  const key = `${cachePrefix()}:ver:${scope}`;
  try {
    const raw = await store.get(key);
    const parsed = raw ? Number(raw) : NaN;
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    const fallback = await defaultMemory.get(key);
    return fallback ? Number(fallback) || 0 : 0;
  }
}

export async function bumpCacheVersion(
  scopes: string[],
  store: Store = activeStore(),
): Promise<void> {
  await Promise.all(
    scopes.map(async (scope) => {
      const key = `${cachePrefix()}:ver:${scope}`;
      await defaultMemory.incr(key);
      if (store !== defaultMemory) {
        try {
          await store.incr(key);
        } catch {
          /* Ignore transient remote Redis failure; TTL bounds staleness. */
        }
      }
    }),
  );
}

export async function cachedJson<T>(
  key: string,
  ttlSeconds: number,
  compute: () => Promise<T>,
  store: Store = activeStore(),
): Promise<{ value: T; hit: boolean }> {
  const fullKey = `${cachePrefix()}:${key}`;
  try {
    const hit = await store.get(fullKey);
    if (hit !== null) return { value: JSON.parse(hit) as T, hit: true };
  } catch {
    const fallback = await defaultMemory.get(fullKey);
    if (fallback !== null) return { value: JSON.parse(fallback) as T, hit: true };
  }
  const value = await compute();
  const serialized = JSON.stringify(value);
  await defaultMemory.set(fullKey, serialized, ttlSeconds);
  if (store !== defaultMemory) {
    try {
      await store.set(fullKey, serialized, ttlSeconds);
    } catch {
      /* Remote Redis unavailable; memory fallback still serves this instance. */
    }
  }
  return { value, hit: false };
}

export async function cachedBytes(
  key: string,
  ttlSeconds: number,
  compute: () => Promise<Buffer>,
  store: Store = activeStore(),
): Promise<{ bytes: Buffer; hit: boolean }> {
  const fullKey = `${cachePrefix()}:bin:${key}`;
  try {
    const hit = await store.get(fullKey);
    if (hit !== null) return { bytes: Buffer.from(hit, 'base64'), hit: true };
  } catch {
    const fallback = await defaultMemory.get(fullKey);
    if (fallback !== null) return { bytes: Buffer.from(fallback, 'base64'), hit: true };
  }
  const bytes = await compute();
  if (bytes.byteLength <= 2 * 1024 * 1024) {
    const encoded = bytes.toString('base64');
    await defaultMemory.set(fullKey, encoded, ttlSeconds);
    if (store !== defaultMemory) {
      try {
        await store.set(fullKey, encoded, ttlSeconds);
      } catch {
        /* Ignore remote Redis write failure. */
      }
    }
  }
  return { bytes, hit: false };
}

export async function invalidatePatientCache(patientId?: string): Promise<void> {
  const scopes = ['directory', 'operations'];
  if (patientId) scopes.push(`patient:${patientId}`);
  await bumpCacheVersion(scopes);
}

export async function invalidateAccessCache(patientId?: string): Promise<void> {
  const scopes = ['access', 'directory', 'operations', 'admin'];
  if (patientId) scopes.push(`patient:${patientId}`);
  await bumpCacheVersion(scopes);
}

export function resetMemoryCacheForTests() {
  memory.clear();
  counters.clear();
}
