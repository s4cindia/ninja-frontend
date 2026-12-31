import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('react-pdf', () => ({
  pdfjs: {
    getDocument: vi.fn(),
    GlobalWorkerOptions: {},
  },
}));

import { pdfjs } from 'react-pdf';
import { usePdfDocumentProxy, __resetPdfDocumentProxyCacheForTests } from './usePdfDocumentProxy';

const mockGetDocument = vi.mocked(pdfjs.getDocument);

function fakeProxy() {
  return { destroy: vi.fn().mockResolvedValue(undefined) };
}

function queueLoad(proxy: ReturnType<typeof fakeProxy>) {
  mockGetDocument.mockReturnValueOnce({ promise: Promise.resolve(proxy) } as unknown as ReturnType<typeof pdfjs.getDocument>);
}

// Lets a setTimeout callback's own promise chain (e.g. destroy().then(...))
// settle before the next assertion -- vi.advanceTimersByTime only runs the
// timer callback itself, not whatever microtasks it kicks off.
async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('usePdfDocumentProxy', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockGetDocument.mockReset();
  });

  afterEach(() => {
    __resetPdfDocumentProxyCacheForTests();
    vi.useRealTimers();
  });

  it('destroys the proxy once the grace period elapses after the sole consumer unmounts', async () => {
    const proxy = fakeProxy();
    queueLoad(proxy);

    const { result, unmount } = renderHook(() => usePdfDocumentProxy('https://example.com/a.pdf'));
    await flush();
    expect(result.current.proxy).toBe(proxy);

    unmount();
    expect(proxy.destroy).not.toHaveBeenCalled();

    await act(async () => { vi.advanceTimersByTime(29_999); });
    expect(proxy.destroy).not.toHaveBeenCalled();

    await act(async () => { vi.advanceTimersByTime(2); });
    await flush();
    expect(proxy.destroy).toHaveBeenCalledTimes(1);

    // The cache entry is gone -- re-acquiring the same URL loads it again.
    const nextProxy = fakeProxy();
    queueLoad(nextProxy);
    renderHook(() => usePdfDocumentProxy('https://example.com/a.pdf'));
    await flush();
    expect(mockGetDocument).toHaveBeenCalledTimes(2);
  });

  it('does not destroy the proxy while any consumer is still mounted, only after all unmount and the grace period elapses', async () => {
    const proxy = fakeProxy();
    queueLoad(proxy);

    const first = renderHook(() => usePdfDocumentProxy('https://example.com/b.pdf'));
    const second = renderHook(() => usePdfDocumentProxy('https://example.com/b.pdf'));
    await flush();
    expect(mockGetDocument).toHaveBeenCalledTimes(1);

    first.unmount();
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await flush();
    expect(proxy.destroy).not.toHaveBeenCalled();

    second.unmount();
    expect(proxy.destroy).not.toHaveBeenCalled();

    await act(async () => { vi.advanceTimersByTime(30_000); });
    await flush();
    expect(proxy.destroy).toHaveBeenCalledTimes(1);
  });

  it('cancels the pending destroy and reuses the cached proxy if re-acquired within the grace window', async () => {
    const proxy = fakeProxy();
    queueLoad(proxy);

    const first = renderHook(() => usePdfDocumentProxy('https://example.com/c.pdf'));
    await flush();
    first.unmount();

    await act(async () => { vi.advanceTimersByTime(10_000); });

    const second = renderHook(() => usePdfDocumentProxy('https://example.com/c.pdf'));
    await flush();
    expect(second.result.current.proxy).toBe(proxy);
    expect(mockGetDocument).toHaveBeenCalledTimes(1);

    second.unmount();
    await act(async () => { vi.advanceTimersByTime(30_000); });
    await flush();
    expect(proxy.destroy).toHaveBeenCalledTimes(1);
  });

  it('evicts and destroys the least-recently-used entry when the cache exceeds its cap', async () => {
    const proxyA = fakeProxy();
    const proxyB = fakeProxy();
    const proxyC = fakeProxy();
    queueLoad(proxyA);
    queueLoad(proxyB);
    queueLoad(proxyC);

    const a = renderHook(() => usePdfDocumentProxy('https://example.com/lru-a.pdf'));
    await flush();
    a.unmount();

    const b = renderHook(() => usePdfDocumentProxy('https://example.com/lru-b.pdf'));
    await flush();
    b.unmount();

    // Cache is at its cap of 2 (lru-a, lru-b), both refcount 0. A third,
    // distinct URL must evict the least-recently-used one (lru-a) rather
    // than grow unbounded.
    const c = renderHook(() => usePdfDocumentProxy('https://example.com/lru-c.pdf'));
    await flush();

    expect(proxyA.destroy).toHaveBeenCalledTimes(1);
    expect(proxyB.destroy).not.toHaveBeenCalled();
    expect(proxyC.destroy).not.toHaveBeenCalled();

    c.unmount();
  });
});
