import { describe, expect, it, vi } from 'vitest';
import swSource from '../../../public/sw.js?raw';

interface SwTestHarnessOptions {
  scope?: string;
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  initialCache?: Record<string, Response>;
}

function createSwHarness({
  scope = 'https://example.test/vague-sand-pic-vehicle-game/',
  fetchImpl,
  initialCache = {},
}: SwTestHarnessOptions) {
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const store = new Map<string, Response>(Object.entries(initialCache));
  const addAllCalls: string[][] = [];
  const openedCacheNames: string[] = [];

  const cacheObj = {
    addAll: vi.fn(async (urls: string[]) => {
      addAllCalls.push([...urls]);
      for (const u of urls) {
        store.set(u, new Response('cached', { status: 200 }));
      }
    }),
    put: vi.fn(async (req: Request | string, res: Response) => {
      const key = typeof req === 'string' ? req : req.url;
      store.set(key, res);
    }),
    keys: vi.fn(async () => Array.from(store.keys()).map((u) => new Request(u))),
    delete: vi.fn(async (req: Request | string) => {
      const key = typeof req === 'string' ? req : req.url;
      return store.delete(key);
    }),
  };

  const cachesMock = {
    open: vi.fn(async (name: string) => {
      openedCacheNames.push(name);
      return cacheObj;
    }),
    match: vi.fn(async (req: Request | string) => {
      const key = typeof req === 'string' ? req : req.url;
      return store.get(key);
    }),
    keys: vi.fn(async () => [...new Set(openedCacheNames)]),
    delete: vi.fn(async () => true),
  };

  const selfMock = {
    registration: { scope },
    location: new URL(scope),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn() },
    addEventListener: (type: string, cb: (event: unknown) => void) => {
      const arr = listeners.get(type) ?? [];
      arr.push(cb);
      listeners.set(type, arr);
    },
  };

  const fetchMock = vi.fn(fetchImpl);
  const runner = new Function('self', 'caches', 'fetch', 'Response', 'URL', swSource);
  runner(selfMock, cachesMock, fetchMock, Response, URL);

  return {
    selfMock,
    cachesMock,
    cacheObj,
    fetchMock,
    store,
    addAllCalls,
    async dispatchInstall() {
      const pending: Promise<unknown>[] = [];
      for (const cb of listeners.get('install') ?? []) {
        cb({
          waitUntil: (p: Promise<unknown>) => pending.push(p),
        });
      }
      await Promise.all(pending);
    },
    async dispatchFetch(req: Request): Promise<Response | null> {
      let responded: Promise<Response> | null = null;
      const waitUntils: Promise<unknown>[] = [];
      for (const cb of listeners.get('fetch') ?? []) {
        cb({
          request: req,
          respondWith: (p: Promise<Response>) => {
            responded = p;
          },
          waitUntil: (p: Promise<unknown>) => waitUntils.push(p),
        });
      }
      const res: Response | null = responded ? await (responded as Promise<Response>) : null;
      await Promise.all(waitUntils);
      return res;
    },
  };
}

describe('Service Worker offline resilience and Vite hashed-asset precaching', () => {
  it('returns Response.error() instead of rejecting when an uncached /assets/ fetch fails offline', async () => {
    const scope = 'https://example.test/vague-sand-pic-vehicle-game/';
    const harness = createSwHarness({
      scope,
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      },
    });

    const req = new Request(`${scope}assets/index-DeadBeef.js`, { method: 'GET' });
    const res = await harness.dispatchFetch(req);
    expect(res).toBeInstanceOf(Response);
    expect(res!.type).toBe('error');
  });

  it('precaches Vite-hashed ./assets/* entries from ./asset-manifest.json on install and ignores unsafe URLs', async () => {
    const scope = 'https://example.test/vague-sand-pic-vehicle-game/';
    const harness = createSwHarness({
      scope,
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url === `${scope}asset-manifest.json`) {
          return new Response(
            JSON.stringify({
              assets: [
                './assets/index-Abc12345.js',
                './assets/index-Def67890.css',
                './assets/index-Abc12345.js', // duplicate
                'https://evil.example/assets/bad.js', // cross-origin must be ignored
                './not-an-asset.js', // outside /assets/ must be ignored
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response('ok', { status: 200 });
      },
    });

    await harness.dispatchInstall();

    expect(harness.addAllCalls.length).toBe(1);
    const cachedUrls = harness.addAllCalls[0]!;
    expect(cachedUrls).toContain(`${scope}index.html`);
    expect(cachedUrls).toContain(`${scope}assets/index-Abc12345.js`);
    expect(cachedUrls).toContain(`${scope}assets/index-Def67890.css`);
    expect(cachedUrls).not.toContain('https://evil.example/assets/bad.js');
    expect(cachedUrls).not.toContain(`${scope}not-an-asset.js`);
    expect(cachedUrls.filter((u) => u === `${scope}assets/index-Abc12345.js`)).toHaveLength(1);
  });

  it('still installs the core shell cleanly if ./asset-manifest.json is missing or unreachable', async () => {
    const scope = 'https://example.test/vague-sand-pic-vehicle-game/';
    const harness = createSwHarness({
      scope,
      fetchImpl: async () => new Response('Not found', { status: 404 }),
    });

    await harness.dispatchInstall();

    expect(harness.addAllCalls.length).toBe(1);
    expect(harness.addAllCalls[0]).toContain(`${scope}index.html`);
    expect(harness.addAllCalls[0]).toContain(`${scope}manifest.webmanifest`);
  });
});
