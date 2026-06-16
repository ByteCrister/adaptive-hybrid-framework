// hybrid-product.store.ts
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { Product, ProductsResponse, ListQueryParams, OptimisticUpdate } from '@/types/product.types';

// ==================== Configuration ====================
const API_BASE = '/api/products';
const DEFAULT_TTL_MS = 60 * 1000; // 1 minute
const LONG_TTL_MS = 5 * 60 * 1000; // 5 minutes for static data

// Advanced caching thresholds
const COVERAGE_THRESHOLD = 0.7;
const FREQ_THRESHOLD = 3;
const FREQ_WINDOW_MS = 60 * 1000;

// Memory-based cache limiting (store-specific threshold)
/** Estimated max cache memory before LRU eviction kicks in (bytes). */
const MEMORY_THRESHOLD_BYTES = 2 * 1024 * 1024; // 2 MB
const ESTIMATED_BYTES_PER_PRODUCT = 500;
const ESTIMATED_BYTES_PER_LIST_KEY = 64;
const ESTIMATED_BYTES_PER_INTERVAL_REF = 8;
const LIST_CACHE_KEY_OVERHEAD = ESTIMATED_BYTES_PER_LIST_KEY;

// ==================== Types ====================
interface CachedProduct extends Product {
    _cachedAt: number;
    _expiresAt: number;
}

interface IntervalCache {
    skip: number;
    limit: number;
    productIds: number[];
    fetchedAt: number;
    expiresAt: number;
    total: number;
}

interface PendingRequest {
    promise: Promise<ProductsResponse>;
    timestamp: number;
}

interface PendingDetailRequest {
    promise: Promise<Product>;
    timestamp: number;
}

// Metrics collection
interface Metrics {
    // Performance (latency samples)
    latencySamples: number[];            // store all request latencies (ms)
    cacheHitLatencies: number[];
    partialSynthesisLatencies: number[];
    networkLatencies: number[];

    // Efficiency
    cacheHitCount: number;               // by request
    cacheMissCount: number;
    totalBytesTransferred: number;       // approximated by product count
    totalBytesRequested: number;         // naive total products requested
    totalDuplicatedProducts: number;     // sum of product references in intervals
    uniqueProductsCount: number;         // actual distinct products in cache

    // Consistency
    stalenessWindows: number[];          // time between mutation and fresh data (ms)
    optimisticRollbackSuccess: number;
    optimisticRollbackFailure: number;
    crossViewPropagationDelays: number[]; // time from mutation to list update

    // Overhead
    cacheReadTimes: number[];            // ms to read/check cache
    cacheWriteTimes: number[];           // ms to write to cache
    memoryEstimate: number;              // rough bytes (approx)
    dedupTableSize: number;              // pending request map sizes (logged per snapshot)
    requestWaterfallDepths: number[];    // sequential network waves per user action
}

// ==================== Store State ====================
interface ProductStoreState {
    products: Record<number, CachedProduct>;
    listCache: Record<string, IntervalCache[]>;
    queryMetadata: Record<string, { lastFullFetch: number; total: number }>;
    requestFrequency: Record<string, number[]>;
    pendingListRequests: Map<string, PendingRequest>;
    pendingDetailRequests: Map<number, PendingDetailRequest>;
    listLoading: Record<string, boolean>;
    detailLoading: Record<number, boolean>;
    mutationLoading: Record<number, boolean>;
    listErrors: Record<string, string | null>;
    detailErrors: Record<number, string | null>;
    mutationErrors: Record<number, string | null>;
    optimisticUpdates: OptimisticUpdate[];

    // Metrics
    metrics: Metrics;

    // Actions
    generateBaseKey: (params: Omit<ListQueryParams, 'limit' | 'skip'>) => string;
    normalizeAndCacheProduct: (product: Product, ttlMs?: number) => void;
    recordRequest: (queryKey: string) => void;
    getRequestFrequency: (queryKey: string, windowMs?: number) => number;
    getCoverageRatio: (baseKey: string, skip: number, limit: number) => {
        ratio: number;
        coveredProductIds: (number | null)[];
        missingRanges: { skip: number; limit: number }[];
    };
    fetchProducts: (params: ListQueryParams, forceRefresh?: boolean) => Promise<Product[]>;
    fetchProductById: (id: number, forceRefresh?: boolean) => Promise<Product>;
    optimisticUpdateProduct: (productId: number, updates: Partial<Product>) => Promise<Product>;
    commitOptimisticUpdate: (productId: number, success: boolean, serverProduct?: Product) => void;
    invalidateProduct: (productId: number) => void;
    invalidateQuery: (baseKey: string) => void;
    invalidateAll: () => void;
    clearErrors: () => void;
    getCachedProduct: (id: number) => Product | null;
    isProductStale: (id: number) => boolean;
    logMetricsSummary: () => void;
    recordStaleness: (mutationTime: number, refreshTime: number) => void;
    recordPropagationDelay: (delayMs: number) => void;
    recordWaterfallDepth: (depth: number) => void;
}

// ==================== Helper Functions ====================
const generateBaseKey = (params: Omit<ListQueryParams, 'limit' | 'skip'>): string => {
    const { category, search, sortBy, order } = params;
    return `cat:${category ?? 'none'}|search:${search ?? 'none'}|sort:${sortBy ?? 'none'}|order:${order ?? 'none'}`;
};

const buildApiUrl = (params: ListQueryParams): string => {
    let url = `${API_BASE}?limit=${params.limit}&skip=${params.skip}`;
    if (params.search?.trim()) url += `&search=${encodeURIComponent(params.search)}`;
    else if (params.category && params.category !== 'none') url += `&category=${encodeURIComponent(params.category)}`;
    if (params.sortBy) url += `&sortBy=${params.sortBy}&order=${params.order || 'asc'}`;
    url += '&select=id,title,description,category,price,discountPercentage,rating,stock,brand,thumbnail,images';
    return url;
};

const buildProductDetailUrl = (id: number): string => `${API_BASE}/${id}`;

const isRangeCovered = (intervals: IntervalCache[], skip: number, limit: number): { covered: boolean; productIds: number[] } => {
    const requiredIndices = new Set<number>();
    for (let i = 0; i < limit; i++) requiredIndices.add(skip + i);
    const productIdMap = new Map<number, number>();
    for (const interval of intervals) {
        if (Date.now() > interval.expiresAt) continue;
        for (let i = 0; i < interval.limit; i++) {
            const position = interval.skip + i;
            if (requiredIndices.has(position)) productIdMap.set(position, interval.productIds[i]);
        }
    }
    const covered = requiredIndices.size === productIdMap.size;
    const productIds = Array.from({ length: limit }, (_, i) => productIdMap.get(skip + i) ?? -1);
    return { covered, productIds };
};

const mergeInterval = (intervals: IntervalCache[], newInterval: IntervalCache): IntervalCache[] => {
    const merged = [...intervals, newInterval];
    merged.sort((a, b) => a.skip - b.skip);
    const result: IntervalCache[] = [];
    for (const interval of merged) {
        if (result.length === 0) { result.push(interval); continue; }
        const last = result[result.length - 1];
        const lastEnd = last.skip + last.limit;
        const currentStart = interval.skip;
        if (currentStart <= lastEnd) {
            const newEnd = Math.max(lastEnd, interval.skip + interval.limit);
            const mergedIds: number[] = [];
            const lastIds = last.productIds;
            const currentIds = interval.productIds;
            for (let i = 0; i < newEnd - last.skip; i++) {
                const pos = last.skip + i;
                if (pos < last.skip + last.limit) mergedIds.push(lastIds[i]);
                else if (pos >= interval.skip && pos < interval.skip + interval.limit) mergedIds.push(currentIds[pos - interval.skip]);
                else mergedIds.push(-1);
            }
            result[result.length - 1] = {
                ...last,
                limit: newEnd - last.skip,
                productIds: mergedIds,
                fetchedAt: Math.max(last.fetchedAt, interval.fetchedAt),
                expiresAt: Math.min(last.expiresAt, interval.expiresAt),
                total: Math.max(last.total, interval.total),
            };
        } else {
            result.push(interval);
        }
    }
    return result;
};

// ==================== Optimistic Rollback Stack (O(1) lookup) ====================
/**
 * Optimistic update flow:
 * 1. Snapshot previous product state before mutation.
 * 2. Apply updates immediately to `products[id]` for instant UI feedback.
 * 3. Push snapshot onto this Map keyed by productId.
 * 4. On API success: remove entry and replace with server payload.
 * 5. On API failure: restore snapshot from this Map (rollback).
 *
 * Map-based stack gives O(1) push, get, and delete vs scanning an array.
 */
const optimisticRollbackStack = new Map<number, OptimisticUpdate>();

// ==================== LRU Access Tracking ====================
/**
 * LRU eviction logic:
 * - JavaScript Map preserves insertion order; re-insert on access moves entry to "most recent".
 * - Oldest entries are evicted first when estimated memory exceeds MEMORY_THRESHOLD_BYTES.
 * - Products with pending optimistic updates are protected from eviction.
 */
const productLruOrder = new Map<number, true>();
const listCacheLruOrder = new Map<string, true>();

let memoryEvictionScheduled = false;

const touchProductLru = (productId: number): void => {
    productLruOrder.delete(productId);
    productLruOrder.set(productId, true);
};

const touchListCacheLru = (baseKey: string): void => {
    listCacheLruOrder.delete(baseKey);
    listCacheLruOrder.set(baseKey, true);
};

const removeProductLru = (productId: number): void => {
    productLruOrder.delete(productId);
};

const estimateProductsMemory = (products: Record<number, CachedProduct>): number =>
    Object.keys(products).length * ESTIMATED_BYTES_PER_PRODUCT;

const estimateListCacheMemory = (listCache: Record<string, IntervalCache[]>): number => {
    let bytes = 0;
    for (const [baseKey, intervals] of Object.entries(listCache)) {
        bytes += baseKey.length * 2 + LIST_CACHE_KEY_OVERHEAD;
        for (const interval of intervals) {
            bytes += interval.productIds.length * ESTIMATED_BYTES_PER_INTERVAL_REF + 64;
        }
    }
    return bytes;
};

const estimateCacheMemory = (state: {
    products: Record<number, CachedProduct>;
    listCache: Record<string, IntervalCache[]>;
    queryMetadata: Record<string, { lastFullFetch: number; total: number }>;
}): number =>
    estimateProductsMemory(state.products)
    + estimateListCacheMemory(state.listCache)
    + JSON.stringify(state.queryMetadata).length;

/**
 * Rollback mechanism:
 * Restores the exact pre-mutation product snapshot while preserving cache timestamps
 * so TTL semantics stay consistent and list views (which reference product IDs) remain valid.
 */
const buildRestoredCachedProduct = (
    rollback: OptimisticUpdate,
    cachedAt: number,
    expiresAt: number,
): CachedProduct => ({
    ...rollback.previousState,
    _cachedAt: cachedAt,
    _expiresAt: expiresAt,
});

const snapshotProductForRollback = (product: CachedProduct): Product => {
    const { _cachedAt: cachedAtMarker, _expiresAt: expiresAtMarker, ...cleanProduct } = product;
    void cachedAtMarker;
    void expiresAtMarker;
    return structuredClone(cleanProduct) as Product;
};

const syncOptimisticUpdatesState = (stack: Map<number, OptimisticUpdate>): OptimisticUpdate[] =>
    Array.from(stack.values());

/**
 * Memory threshold handling:
 * Scheduled via queueMicrotask so reads/writes are not blocked by eviction work.
 * Evicts LRU products first, then LRU list-cache keys if still over threshold.
 */
const createMemoryEvictionScheduler = (
    get: () => ProductStoreState,
    set: (
        partial:
            | ProductStoreState
            | Partial<ProductStoreState>
            | ((state: ProductStoreState) => Partial<ProductStoreState>)
    ) => void,
) => {
    const runMemoryEviction = (): void => {
        memoryEvictionScheduled = false;

        const state = get();
        let estimatedMemory = estimateCacheMemory(state);
        if (estimatedMemory <= MEMORY_THRESHOLD_BYTES) {
            return;
        }

        const protectedProductIds = new Set(optimisticRollbackStack.keys());
        const evictedProductIds: number[] = [];
        const evictedListKeys: string[] = [];

        // Phase 1: evict least recently used products (skip pending optimistic mutations)
        for (const productId of productLruOrder.keys()) {
            if (estimatedMemory <= MEMORY_THRESHOLD_BYTES) break;
            if (protectedProductIds.has(productId)) continue;

            evictedProductIds.push(productId);
            productLruOrder.delete(productId);
            estimatedMemory -= ESTIMATED_BYTES_PER_PRODUCT;
        }

        // Phase 2: evict least recently used list-cache query keys if still over threshold
        for (const baseKey of listCacheLruOrder.keys()) {
            if (estimatedMemory <= MEMORY_THRESHOLD_BYTES) break;

            evictedListKeys.push(baseKey);
            listCacheLruOrder.delete(baseKey);
            const intervals = state.listCache[baseKey] || [];
            estimatedMemory -= baseKey.length * 2 + LIST_CACHE_KEY_OVERHEAD;
            for (const interval of intervals) {
                estimatedMemory -= interval.productIds.length * ESTIMATED_BYTES_PER_INTERVAL_REF + 64;
            }
            estimatedMemory -= JSON.stringify(state.queryMetadata[baseKey] ?? {}).length;
        }

        if (evictedProductIds.length === 0 && evictedListKeys.length === 0) {
            return;
        }

        set((current) => {
            const products = { ...current.products };
            for (const id of evictedProductIds) {
                delete products[id];
            }

            const listCache = { ...current.listCache };
            const queryMetadata = { ...current.queryMetadata };
            for (const baseKey of evictedListKeys) {
                delete listCache[baseKey];
                delete queryMetadata[baseKey];
            }

            const memoryEstimate = estimateCacheMemory({ products, listCache, queryMetadata });
            return { products, listCache, queryMetadata, metrics: { ...current.metrics, memoryEstimate } };
        });
    };

    return (): void => {
        if (memoryEvictionScheduled) return;
        memoryEvictionScheduled = true;
        queueMicrotask(runMemoryEviction);
    };
};

// ==================== Zustand Store ====================
export const useHybridProductStore = create<ProductStoreState>()(
    devtools(
        (set, get) => {
            const scheduleMemoryEviction = createMemoryEvictionScheduler(get, set);

            return {
            // Initial state
            products: {},
            listCache: {},
            queryMetadata: {},
            requestFrequency: {},
            pendingListRequests: new Map(),
            pendingDetailRequests: new Map(),
            listLoading: {},
            detailLoading: {},
            mutationLoading: {},
            listErrors: {},
            detailErrors: {},
            mutationErrors: {},
            optimisticUpdates: [],

            metrics: {
                latencySamples: [],
                cacheHitLatencies: [],
                partialSynthesisLatencies: [],
                networkLatencies: [],
                cacheHitCount: 0,
                cacheMissCount: 0,
                totalBytesTransferred: 0,
                totalBytesRequested: 0,
                totalDuplicatedProducts: 0,
                uniqueProductsCount: 0,
                stalenessWindows: [],
                optimisticRollbackSuccess: 0,
                optimisticRollbackFailure: 0,
                crossViewPropagationDelays: [],
                cacheReadTimes: [],
                cacheWriteTimes: [],
                memoryEstimate: 0,
                dedupTableSize: 0,
                requestWaterfallDepths: [],
            },

            recordWaterfallDepth: (depth) => {
                console.log(`[Waterfall] Request depth: ${depth} sequential network call(s)`);
                set((state) => ({
                    metrics: {
                        ...state.metrics,
                        requestWaterfallDepths: [...state.metrics.requestWaterfallDepths, depth],
                    },
                }));
            },

            generateBaseKey: (params) => generateBaseKey(params),

            normalizeAndCacheProduct: (product, ttlMs = DEFAULT_TTL_MS) => {
                const start = performance.now();
                const now = Date.now();
                touchProductLru(product.id);
                set((state) => {
                    const products = {
                        ...state.products,
                        [product.id]: { ...product, _cachedAt: now, _expiresAt: now + ttlMs },
                    };
                    const memoryEstimate = estimateCacheMemory({
                        products,
                        listCache: state.listCache,
                        queryMetadata: state.queryMetadata,
                    });
                    return {
                        products,
                        metrics: {
                            ...state.metrics,
                            memoryEstimate,
                            uniqueProductsCount: Object.keys(products).length,
                        },
                    };
                });
                const duration = performance.now() - start;
                set((state) => ({
                    metrics: {
                        ...state.metrics,
                        cacheWriteTimes: [...state.metrics.cacheWriteTimes, duration],
                    },
                }));
                scheduleMemoryEviction();
            },

            recordRequest: (queryKey: string) => {
                const now = Date.now();
                set((state) => {
                    const existing = state.requestFrequency[queryKey] || [];
                    const filtered = existing.filter(ts => now - ts < FREQ_WINDOW_MS);
                    return {
                        requestFrequency: {
                            ...state.requestFrequency,
                            [queryKey]: [...filtered, now],
                        },
                    };
                });
            },

            getRequestFrequency: (queryKey: string, windowMs = FREQ_WINDOW_MS) => {
                const timestamps = get().requestFrequency[queryKey] || [];
                const now = Date.now();
                return timestamps.filter(ts => now - ts < windowMs).length;
            },

            getCoverageRatio: (baseKey: string, skip: number, limit: number) => {
                const intervals = (get().listCache[baseKey] || []).filter(i => Date.now() <= i.expiresAt);
                const requiredPositions = new Set<number>();
                for (let i = 0; i < limit; i++) requiredPositions.add(skip + i);
                const coveredPositions = new Set<number>();
                const coveredProductIds: (number | null)[] = new Array(limit).fill(null);
                const missingRanges: { skip: number; limit: number }[] = [];

                for (const interval of intervals) {
                    for (let i = 0; i < interval.limit; i++) {
                        const pos = interval.skip + i;
                        if (requiredPositions.has(pos)) {
                            coveredPositions.add(pos);
                            coveredProductIds[pos - skip] = interval.productIds[i];
                        }
                    }
                }

                const ratio = coveredPositions.size / limit;
                let missingStart: number | null = null;
                for (let i = 0; i < limit; i++) {
                    const pos = skip + i;
                    if (!coveredPositions.has(pos)) {
                        if (missingStart === null) missingStart = pos;
                    } else {
                        if (missingStart !== null) {
                            missingRanges.push({ skip: missingStart, limit: pos - missingStart });
                            missingStart = null;
                        }
                    }
                }
                if (missingStart !== null) missingRanges.push({ skip: missingStart, limit: (skip + limit) - missingStart });

                return { ratio, coveredProductIds, missingRanges };
            },

            fetchProducts: async (params, forceRefresh = false) => {
                const perfStart = performance.now();
                const baseKey = generateBaseKey(params);
                const { skip, limit } = params;
                const requestKey = `${baseKey}|skip:${skip}|limit:${limit}`;

                get().recordRequest(requestKey);
                let requestType: 'cache-hit' | 'partial-synthesis' | 'network' = 'network';
                let actualProductsFetchedCount = limit; // naive without cache

                if (!forceRefresh) {
                    const intervals = get().listCache[baseKey] || [];
                    const { covered, productIds: fullCoverIds } = isRangeCovered(intervals, skip, limit);

                    if (covered) {
                        const synthesized: Product[] = [];
                        let allValid = true;
                        for (const pid of fullCoverIds) {
                            const p = get().products[pid];
                            if (p && Date.now() <= p._expiresAt) synthesized.push(p);
                            else { allValid = false; break; }
                        }
                        if (allValid && synthesized.length === limit) {
                            const duration = performance.now() - perfStart;
                            console.log(`[Performance] CACHE HIT for ${requestKey} - ${duration.toFixed(2)}ms`);
                            requestType = 'cache-hit';
                            get().recordWaterfallDepth(0);
                            touchListCacheLru(baseKey);
                            for (const pid of fullCoverIds) touchProductLru(pid);
                            set((state) => ({
                                metrics: {
                                    ...state.metrics,
                                    cacheHitCount: state.metrics.cacheHitCount + 1,
                                    latencySamples: [...state.metrics.latencySamples, duration],
                                    cacheHitLatencies: [...state.metrics.cacheHitLatencies, duration],
                                    totalBytesRequested: state.metrics.totalBytesRequested + limit,
                                    totalBytesTransferred: state.metrics.totalBytesTransferred, // 0 bytes transferred
                                },
                            }));
                            return synthesized;
                        }
                    }

                    const { ratio, missingRanges, coveredProductIds } = get().getCoverageRatio(baseKey, skip, limit);
                    const freq = get().getRequestFrequency(requestKey);

                    if (ratio >= COVERAGE_THRESHOLD && freq >= FREQ_THRESHOLD) {
                        console.log(`[Efficiency] Partial synthesis: coverage=${ratio.toFixed(2)}, freq=${freq}`);
                        const cachedProducts: (Product | null)[] = coveredProductIds.map(pid => {
                            if (pid === null) return null;
                            const p = get().products[pid];
                            return (p && Date.now() <= p._expiresAt) ? p : null;
                        });

                        const missingFetches = missingRanges.map(async (range) => {
                            const url = buildApiUrl({ ...params, skip: range.skip, limit: range.limit });
                            const res = await fetch(url);
                            if (!res.ok) throw new Error(`HTTP ${res.status}`);
                            const data: ProductsResponse = await res.json();
                            const ttl = params.search || params.category ? DEFAULT_TTL_MS : LONG_TTL_MS;
                            data.products.forEach(p => get().normalizeAndCacheProduct(p, ttl));
                            const newInterval: IntervalCache = {
                                skip: data.skip,
                                limit: data.limit,
                                productIds: data.products.map(p => p.id),
                                fetchedAt: Date.now(),
                                expiresAt: Date.now() + ttl,
                                total: data.total,
                            };
                            set((state) => {
                                const existing = state.listCache[baseKey] || [];
                                touchListCacheLru(baseKey);
                                return {
                                    listCache: {
                                        ...state.listCache,
                                        [baseKey]: mergeInterval(existing, newInterval),
                                    },
                                };
                            });
                            return { range, products: data.products };
                        });

                        const fetchedResults = await Promise.all(missingFetches);
                        touchListCacheLru(baseKey);
                        const finalProducts: Product[] = new Array(limit);
                        for (let i = 0; i < limit; i++) if (cachedProducts[i]) finalProducts[i] = cachedProducts[i]!;
                        for (const result of fetchedResults) {
                            const { range, products } = result;
                            for (let j = 0; j < products.length; j++) {
                                const pos = range.skip + j;
                                if (pos >= skip && pos < skip + limit) finalProducts[pos - skip] = products[j];
                            }
                        }
                        if (finalProducts.every(p => p !== undefined)) {
                            const duration = performance.now() - perfStart;
                            console.log(`[Performance] PARTIAL SYNTHESIS for ${requestKey} - ${duration.toFixed(2)}ms`);
                            requestType = 'partial-synthesis';
                            get().recordWaterfallDepth(1);
                            const fetchedProductCount = missingRanges.reduce((sum, r) => sum + r.limit, 0);
                            actualProductsFetchedCount = fetchedProductCount;
                            set((state) => ({
                                metrics: {
                                    ...state.metrics,
                                    cacheHitCount: state.metrics.cacheHitCount + 1,
                                    latencySamples: [...state.metrics.latencySamples, duration],
                                    partialSynthesisLatencies: [...state.metrics.partialSynthesisLatencies, duration],
                                    totalBytesRequested: state.metrics.totalBytesRequested + limit,
                                    totalBytesTransferred: state.metrics.totalBytesTransferred + fetchedProductCount,
                                },
                            }));
                            return finalProducts;
                        } else {
                            console.warn(`[Partial Synthesis] Incomplete, fallback to full fetch`);
                        }
                    }
                }

                // Full network fetch with dedup
                const pending = get().pendingListRequests.get(requestKey);
                if (pending && !forceRefresh) {
                    console.log(`[Dedup] Reusing pending request for ${requestKey}`);
                    const response = await pending.promise;
                    const duration = performance.now() - perfStart;
                    set((state) => ({
                        metrics: {
                            ...state.metrics,
                            cacheMissCount: state.metrics.cacheMissCount + 1,
                            latencySamples: [...state.metrics.latencySamples, duration],
                            networkLatencies: [...state.metrics.networkLatencies, duration],
                            totalBytesRequested: state.metrics.totalBytesRequested + limit,
                            totalBytesTransferred: state.metrics.totalBytesTransferred + limit,
                        },
                    }));
                    return response.products;
                }

                set((state) => ({
                    listLoading: { ...state.listLoading, [requestKey]: true },
                    listErrors: { ...state.listErrors, [requestKey]: null },
                }));

                const url = buildApiUrl(params);
                const requestPromise = fetch(url)
                    .then(async (res) => {
                        if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
                        const data: ProductsResponse = await res.json();
                        const ttl = params.search || params.category ? DEFAULT_TTL_MS : LONG_TTL_MS;
                        data.products.forEach(p => get().normalizeAndCacheProduct(p, ttl));
                        const newInterval: IntervalCache = {
                            skip: data.skip,
                            limit: data.limit,
                            productIds: data.products.map(p => p.id),
                            fetchedAt: Date.now(),
                            expiresAt: Date.now() + ttl,
                            total: data.total,
                        };
                        set((state) => {
                            const existing = state.listCache[baseKey] || [];
                            touchListCacheLru(baseKey);
                            return {
                                listCache: { ...state.listCache, [baseKey]: mergeInterval(existing, newInterval) },
                                queryMetadata: { ...state.queryMetadata, [baseKey]: { lastFullFetch: Date.now(), total: data.total } },
                            };
                        });
                        return data;
                    })
                    .finally(() => {
                        set((state) => ({
                            pendingListRequests: (() => { const m = new Map(state.pendingListRequests); m.delete(requestKey); return m; })(),
                            listLoading: { ...state.listLoading, [requestKey]: false },
                        }));
                    });

                set((state) => ({
                    pendingListRequests: new Map(state.pendingListRequests).set(requestKey, { promise: requestPromise, timestamp: Date.now() }),
                }));

                try {
                    const response = await requestPromise;
                    const duration = performance.now() - perfStart;
                    console.log(`[Performance] NETWORK FETCH for ${requestKey} - ${duration.toFixed(2)}ms`);
                    get().recordWaterfallDepth(1);
                    set((state) => ({
                        metrics: {
                            ...state.metrics,
                            cacheMissCount: state.metrics.cacheMissCount + 1,
                            latencySamples: [...state.metrics.latencySamples, duration],
                            networkLatencies: [...state.metrics.networkLatencies, duration],
                            totalBytesRequested: state.metrics.totalBytesRequested + limit,
                            totalBytesTransferred: state.metrics.totalBytesTransferred + limit,
                        },
                    }));
                    return response.products;
                } catch (error) {
                    const errorMessage = error instanceof Error ? error.message : 'Failed to fetch products';
                    set((state) => ({ listErrors: { ...state.listErrors, [requestKey]: errorMessage } }));
                    throw error;
                }
            },

            fetchProductById: async (id, forceRefresh = false) => {
                if (!forceRefresh) {
                    const cached = get().products[id];
                    if (cached && Date.now() <= cached._expiresAt) {
                        console.log(`[Cache Hit] Product ${id}`);
                        touchProductLru(id);
                        get().recordWaterfallDepth(0);
                        return cached;
                    }
                }
                const pending = get().pendingDetailRequests.get(id);
                if (pending && !forceRefresh) {
                    console.log(`[Dedup] Reusing pending detail request for product ${id}`);
                    return pending.promise;
                }
                set((state) => ({ detailLoading: { ...state.detailLoading, [id]: true }, detailErrors: { ...state.detailErrors, [id]: null } }));
                const url = buildProductDetailUrl(id);
                const requestPromise = fetch(url)
                    .then(async (res) => {
                        if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
                        const product: Product = await res.json();
                        get().normalizeAndCacheProduct(product, LONG_TTL_MS);
                        return product;
                    })
                    .finally(() => {
                        set((state) => ({
                            pendingDetailRequests: (() => { const m = new Map(state.pendingDetailRequests); m.delete(id); return m; })(),
                            detailLoading: { ...state.detailLoading, [id]: false },
                        }));
                    });
                set((state) => ({ pendingDetailRequests: new Map(state.pendingDetailRequests).set(id, { promise: requestPromise, timestamp: Date.now() }) }));
                try {
                    const product = await requestPromise;
                    get().recordWaterfallDepth(1);
                    return product;
                }
                catch (error) {
                    const errorMessage = error instanceof Error ? error.message : 'Failed to fetch product';
                    set((state) => ({ detailErrors: { ...state.detailErrors, [id]: errorMessage } }));
                    throw error;
                }
            },

            optimisticUpdateProduct: async (productId, updates) => {
                const mutationStart = performance.now();
                const currentProduct = get().products[productId];
                if (!currentProduct) throw new Error(`Product ${productId} not found in cache`);

                // Snapshot full product for reliable rollback (deep clone avoids shared nested refs)
                const previousSnapshot = snapshotProductForRollback(currentProduct);
                const rollbackEntry: OptimisticUpdate = {
                    productId,
                    previousState: previousSnapshot,
                    updates,
                    timestamp: Date.now(),
                };

                // O(1) push onto rollback stack before applying optimistic state
                optimisticRollbackStack.set(productId, rollbackEntry);

                const optimisticProduct: CachedProduct = {
                    ...currentProduct,
                    ...updates,
                    _cachedAt: currentProduct._cachedAt,
                    _expiresAt: currentProduct._expiresAt,
                };
                touchProductLru(productId);

                // Immediate O(1) store update for UI
                set((state) => ({
                    products: { ...state.products, [productId]: optimisticProduct },
                    mutationLoading: { ...state.mutationLoading, [productId]: true },
                    mutationErrors: { ...state.mutationErrors, [productId]: null },
                    optimisticUpdates: syncOptimisticUpdatesState(optimisticRollbackStack),
                }));

                try {
                    const response = await fetch(`${API_BASE}/${productId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(updates) });
                    if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
                    const serverProduct: Product = await response.json();

                    // Success path: drop rollback entry and commit authoritative server payload
                    optimisticRollbackStack.delete(productId);
                    get().normalizeAndCacheProduct(serverProduct, LONG_TTL_MS);
                    set((state) => ({
                        optimisticUpdates: syncOptimisticUpdatesState(optimisticRollbackStack),
                        mutationLoading: { ...state.mutationLoading, [productId]: false },
                    }));

                    const staleness = performance.now() - mutationStart;
                    set((state) => ({
                        metrics: {
                            ...state.metrics,
                            stalenessWindows: [...state.metrics.stalenessWindows, staleness],
                            optimisticRollbackSuccess: state.metrics.optimisticRollbackSuccess + 1,
                        },
                    }));
                    return serverProduct;
                } catch (error) {
                    // Rollback path: restore pre-mutation snapshot from stack in a single atomic update
                    const rollback = optimisticRollbackStack.get(productId);
                    optimisticRollbackStack.delete(productId);

                    if (rollback) {
                        const restoredProduct = buildRestoredCachedProduct(
                            rollback,
                            currentProduct._cachedAt,
                            currentProduct._expiresAt,
                        );
                        set((state) => ({
                            products: { ...state.products, [productId]: restoredProduct },
                            mutationErrors: { ...state.mutationErrors, [productId]: error instanceof Error ? error.message : 'Update failed' },
                            mutationLoading: { ...state.mutationLoading, [productId]: false },
                            optimisticUpdates: syncOptimisticUpdatesState(optimisticRollbackStack),
                        }));
                    } else {
                        set((state) => ({
                            mutationErrors: { ...state.mutationErrors, [productId]: error instanceof Error ? error.message : 'Update failed' },
                            mutationLoading: { ...state.mutationLoading, [productId]: false },
                            optimisticUpdates: syncOptimisticUpdatesState(optimisticRollbackStack),
                        }));
                    }

                    set((state) => ({
                        metrics: {
                            ...state.metrics,
                            optimisticRollbackFailure: state.metrics.optimisticRollbackFailure + 1,
                        },
                    }));
                    throw error;
                }
            },

            commitOptimisticUpdate: (productId, success, serverProduct) => {
                if (success && serverProduct) {
                    optimisticRollbackStack.delete(productId);
                    get().normalizeAndCacheProduct(serverProduct, LONG_TTL_MS);
                    set(() => ({
                        optimisticUpdates: syncOptimisticUpdatesState(optimisticRollbackStack),
                    }));
                    return;
                }

                const rollback = optimisticRollbackStack.get(productId);
                if (!rollback) return;

                optimisticRollbackStack.delete(productId);
                const currentCached = get().products[productId];
                const restoredProduct = buildRestoredCachedProduct(
                    rollback,
                    currentCached?._cachedAt ?? Date.now(),
                    currentCached?._expiresAt ?? Date.now() + DEFAULT_TTL_MS,
                );

                set((state) => ({
                    products: { ...state.products, [productId]: restoredProduct },
                    optimisticUpdates: syncOptimisticUpdatesState(optimisticRollbackStack),
                }));
            },

            recordStaleness: (mutationTime: number, refreshTime: number) => {
                set((state) => ({
                    metrics: {
                        ...state.metrics,
                        stalenessWindows: [...state.metrics.stalenessWindows, refreshTime - mutationTime],
                    },
                }));
            },

            recordPropagationDelay: (delayMs: number) => {
                set((state) => ({
                    metrics: {
                        ...state.metrics,
                        crossViewPropagationDelays: [...state.metrics.crossViewPropagationDelays, delayMs],
                    },
                }));
            },

            invalidateProduct: (productId) => {
                optimisticRollbackStack.delete(productId);
                removeProductLru(productId);
                set((state) => {
                    const newProducts = { ...state.products };
                    delete newProducts[productId];
                    return {
                        products: newProducts,
                        optimisticUpdates: syncOptimisticUpdatesState(optimisticRollbackStack),
                    };
                });
            },

            invalidateQuery: (baseKey) => {
                listCacheLruOrder.delete(baseKey);
                set((state) => {
                    const newListCache = { ...state.listCache };
                    delete newListCache[baseKey];
                    const newMetadata = { ...state.queryMetadata };
                    delete newMetadata[baseKey];
                    return { listCache: newListCache, queryMetadata: newMetadata };
                });
            },

            invalidateAll: () => {
                optimisticRollbackStack.clear();
                productLruOrder.clear();
                listCacheLruOrder.clear();
                set({
                    products: {},
                    listCache: {},
                    queryMetadata: {},
                    requestFrequency: {},
                    pendingListRequests: new Map(),
                    pendingDetailRequests: new Map(),
                    optimisticUpdates: [],
                });
            },

            clearErrors: () => set({ listErrors: {}, detailErrors: {}, mutationErrors: {} }),

            getCachedProduct: (id) => {
                const product = get().products[id];
                if (product && Date.now() <= product._expiresAt) {
                    touchProductLru(id);
                    return product;
                }
                return null;
            },

            isProductStale: (id) => {
                const product = get().products[id];
                return !product || Date.now() > product._expiresAt;
            },

            logMetricsSummary: () => {
                const m = get().metrics;
                const p50 = (arr: number[]) => arr.sort((a, b) => a - b)[Math.floor(arr.length * 0.5)] || 0;
                const p95 = (arr: number[]) => arr.sort((a, b) => a - b)[Math.floor(arr.length * 0.95)] || 0;
                const p99 = (arr: number[]) => arr.sort((a, b) => a - b)[Math.floor(arr.length * 0.99)] || 0;
                const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / (arr.length || 1);

                console.group('📊 Performance Metrics (Hybrid Cache)');
                console.log(`P50 Latency: ${p50(m.latencySamples).toFixed(2)}ms`);
                console.log(`P95 Latency: ${p95(m.latencySamples).toFixed(2)}ms`);
                console.log(`P99 Latency: ${p99(m.latencySamples).toFixed(2)}ms`);
                console.log(`Cache Hit P95: ${p95(m.cacheHitLatencies).toFixed(2)}ms`);
                console.log(`Partial Synth P95: ${p95(m.partialSynthesisLatencies).toFixed(2)}ms`);
                console.log(`Network P95: ${p95(m.networkLatencies).toFixed(2)}ms`);
                const avgWaterfall = avg(m.requestWaterfallDepths);
                console.log(`Avg Request Waterfall Depth: ${avgWaterfall.toFixed(2)} network call(s) per action`);
                console.groupEnd();

                console.group('📈 Efficiency Metrics (Hybrid Cache)');
                const totalReqs = m.cacheHitCount + m.cacheMissCount;
                const hitRatio = totalReqs ? (m.cacheHitCount / totalReqs) : 0;
                console.log(`Cache Hit Ratio (by request): ${(hitRatio * 100).toFixed(1)}% (${m.cacheHitCount} hits / ${totalReqs} reqs)`);
                const byteHitRatio = m.totalBytesRequested ? 1 - (m.totalBytesTransferred / m.totalBytesRequested) : 0;
                console.log(`Cache Hit Ratio (by bytes): ${(byteHitRatio * 100).toFixed(1)}% (saved ${m.totalBytesRequested - m.totalBytesTransferred} products)`);
                const redundancyElimination = m.totalBytesRequested ? 1 - (m.totalBytesTransferred / m.totalBytesRequested) : 0;
                console.log(`Redundancy Elimination Rate: ${(redundancyElimination * 100).toFixed(1)}%`);

                // Normalization gain: total references vs unique products
                let totalRefs = 0;
                Object.values(get().listCache).forEach(intervals => { intervals.forEach(i => { totalRefs += i.productIds.length; }); });
                const uniqueCount = Object.keys(get().products).length;
                const normGain = totalRefs ? 1 - (uniqueCount / totalRefs) : 0;
                console.log(`Normalization Gain: ${(normGain * 100).toFixed(1)}% (${uniqueCount} unique / ${totalRefs} refs)`);
                console.groupEnd();

                console.group('🔄 Consistency Metrics (Hybrid Cache)');
                const avgStaleness = avg(m.stalenessWindows);
                console.log(`Avg Staleness Window: ${avgStaleness.toFixed(2)}ms`);
                const rollbackSuccessRate = m.optimisticRollbackSuccess + m.optimisticRollbackFailure ?
                    (m.optimisticRollbackSuccess / (m.optimisticRollbackSuccess + m.optimisticRollbackFailure)) : 1;
                console.log(`Rollback Success Rate: ${(rollbackSuccessRate * 100).toFixed(1)}%`);
                const avgPropagation = avg(m.crossViewPropagationDelays);
                console.log(`Cross-View Propagation Delay (avg): ${avgPropagation.toFixed(2)}ms`);
                console.groupEnd();

                console.group('⚙️ Overhead Metrics (Hybrid Cache)');
                const avgCacheRead = avg(m.cacheReadTimes);
                const avgCacheWrite = avg(m.cacheWriteTimes);
                console.log(`Cache Read Overhead (avg): ${avgCacheRead.toFixed(3)}ms`);
                console.log(`Cache Write Overhead (avg): ${avgCacheWrite.toFixed(3)}ms`);
                // Rough memory estimate
                const productsSize = Object.keys(get().products).length * 500; // ~500 bytes per product
                const cacheSize = JSON.stringify(get().listCache).length;
                const metadataSize = JSON.stringify(get().queryMetadata).length;
                const totalMem = productsSize + cacheSize + metadataSize;
                console.log(`Estimated Memory Overhead: ~${(totalMem / 1024).toFixed(1)} KB (threshold: ${(MEMORY_THRESHOLD_BYTES / 1024).toFixed(0)} KB)`);
                console.log(`Tracked LRU Products: ${productLruOrder.size}, LRU List Keys: ${listCacheLruOrder.size}`);
                console.log(`Pending Optimistic Rollbacks: ${optimisticRollbackStack.size}`);
                const dedupSize = get().pendingListRequests.size + get().pendingDetailRequests.size;
                console.log(`Deduplication Table Size: ${dedupSize} entries`);
                console.groupEnd();
            },
        };
        },
        { name: 'ProductStore' }
    )
);