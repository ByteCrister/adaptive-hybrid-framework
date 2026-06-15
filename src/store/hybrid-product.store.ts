// hybrid-product.store.ts
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { Product, ProductsResponse, ListQueryParams, OptimisticUpdate } from '@/types/product.types';

// ==================== Configuration ====================
// const API_BASE = 'https://dummyjson.com/products';
const API_BASE = '/api/products';
const DEFAULT_TTL_MS = 60 * 1000; // 1 minute
const LONG_TTL_MS = 5 * 60 * 1000; // 5 minutes for static data

// Advanced caching thresholds
const COVERAGE_THRESHOLD = 0.7;     // 70% coverage needed for partial synthesis
const FREQ_THRESHOLD = 3;           // at least 3 requests per minute to accept lower coverage
const FREQ_WINDOW_MS = 60 * 1000;   // 1 minute sliding window

// ==================== Types for Cache ====================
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

// interface BaseQueryKey {
//     category: string | null;
//     search: string | null;
//     sortBy: string | null;
//     order: 'asc' | 'desc' | null;
// }

interface PendingRequest {
    promise: Promise<ProductsResponse>;
    timestamp: number;
}

interface PendingDetailRequest {
    promise: Promise<Product>;
    timestamp: number;
}

// ==================== Store State ====================
interface ProductStoreState {
    // Normalized entity storage
    products: Record<number, CachedProduct>;

    // Range-based pagination cache per base query
    listCache: Record<string, IntervalCache[]>;

    // TTL for base queries (last fetch time for invalidation triggers)
    queryMetadata: Record<string, { lastFullFetch: number; total: number }>;

    // Request frequency tracking: stores timestamps of each request for a specific queryKey
    requestFrequency: Record<string, number[]>;

    // Pending request deduplication
    pendingListRequests: Map<string, PendingRequest>;
    pendingDetailRequests: Map<number, PendingDetailRequest>;

    // Loading states
    listLoading: Record<string, boolean>;
    detailLoading: Record<number, boolean>;
    mutationLoading: Record<number, boolean>;

    // Error states
    listErrors: Record<string, string | null>;
    detailErrors: Record<number, string | null>;
    mutationErrors: Record<number, string | null>;

    // Optimistic updates tracking
    optimisticUpdates: OptimisticUpdate[];

    // ==================== Actions ====================

    generateBaseKey: (params: Omit<ListQueryParams, 'limit' | 'skip'>) => string;
    normalizeAndCacheProduct: (product: Product, ttlMs?: number) => void;

    // New: record request frequency for a given queryKey
    recordRequest: (queryKey: string) => void;
    // New: get request count in last window
    getRequestFrequency: (queryKey: string, windowMs?: number) => number;

    // New: compute coverage ratio (0..1) for the requested range
    getCoverageRatio: (baseKey: string, skip: number, limit: number) => {
        ratio: number;
        coveredProductIds: (number | null)[];
        missingRanges: { skip: number; limit: number }[];
    };

    // Enhanced fetch with decision logic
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
}

// ==================== Helper Functions ====================
const generateBaseKey = (params: Omit<ListQueryParams, 'limit' | 'skip'>): string => {
    const { category, search, sortBy, order } = params;
    return `cat:${category ?? 'none'}|search:${search ?? 'none'}|sort:${sortBy ?? 'none'}|order:${order ?? 'none'}`;
};

const buildApiUrl = (params: ListQueryParams): string => {
    const url = new URL(`${API_BASE}`, window.location.origin);

    if (params.search && params.search.trim()) {
        url.searchParams.set('search', params.search);
    } else if (params.category && params.category !== 'none') {
        url.searchParams.set('category', params.category);
    }

    url.searchParams.set('limit', params.limit.toString());
    url.searchParams.set('skip', params.skip.toString());

    if (params.sortBy) {
        url.searchParams.set('sortBy', params.sortBy);
        url.searchParams.set('order', params.order || 'asc');
    }

    // Optional: select only needed fields for performance
    url.searchParams.set(
        'select',
        'id title description category price discountPercentage rating stock brand thumbnail images'
    );

    return url.toString();
};

const buildProductDetailUrl = (id: number): string =>
    `${API_BASE}/${id}`;

// Check if an interval fully covers the requested range (legacy function, kept for internal use)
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

// Merge intervals (same as before)
const mergeInterval = (intervals: IntervalCache[], newInterval: IntervalCache): IntervalCache[] => {
    const merged = [...intervals, newInterval];
    merged.sort((a, b) => a.skip - b.skip);
    const result: IntervalCache[] = [];
    for (const interval of merged) {
        if (result.length === 0) {
            result.push(interval);
            continue;
        }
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

// ==================== Zustand Store ====================
export const useHybridProductStore = create<ProductStoreState>()(
    devtools(
        (set, get) => ({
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

            generateBaseKey: (params) => generateBaseKey(params),

            normalizeAndCacheProduct: (product, ttlMs = DEFAULT_TTL_MS) => {
                const now = Date.now();
                set((state) => ({
                    products: {
                        ...state.products,
                        [product.id]: { ...product, _cachedAt: now, _expiresAt: now + ttlMs },
                    },
                }));
            },

            // ---------- Advanced: Request frequency tracking ----------
            recordRequest: (queryKey: string) => {
                const now = Date.now();
                set((state) => {
                    const existing = state.requestFrequency[queryKey] || [];
                    // keep only timestamps within the sliding window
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

            // ---------- Advanced: Coverage ratio calculation ----------
            getCoverageRatio: (baseKey: string, skip: number, limit: number) => {
                const intervals = (get().listCache[baseKey] || []).filter(
                    interval => Date.now() <= interval.expiresAt  // only non-expired intervals
                );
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

                // compute missing ranges (contiguous blocks of missing positions)
                let missingStart: number | null = null;
                for (let i = 0; i < limit; i++) {
                    const pos = skip + i;
                    if (!coveredPositions.has(pos)) {
                        if (missingStart === null) missingStart = pos;
                    } else {
                        if (missingStart !== null) {
                            const missingLimit = pos - missingStart;
                            missingRanges.push({ skip: missingStart, limit: missingLimit });
                            missingStart = null;
                        }
                    }
                }
                if (missingStart !== null) {
                    missingRanges.push({ skip: missingStart, limit: (skip + limit) - missingStart });
                }

                return { ratio, coveredProductIds, missingRanges };
            },

            // ---------- Enhanced fetchProducts with decision logic ----------
            fetchProducts: async (params, forceRefresh = false) => {
                const baseKey = generateBaseKey(params);
                const { skip, limit } = params;
                const requestKey = `${baseKey}|skip:${skip}|limit:${limit}`;

                // Record this request for frequency analysis
                get().recordRequest(requestKey);

                // If forced refresh, skip cache synthesis
                if (!forceRefresh) {
                    const intervals = get().listCache[baseKey] || [];
                    const { covered, productIds: fullCoverIds } = isRangeCovered(intervals, skip, limit);

                    // 100% coverage -> immediate synthesis
                    if (covered) {
                        const synthesized: Product[] = [];
                        let allValid = true;
                        for (const pid of fullCoverIds) {
                            const p = get().products[pid];
                            if (p && Date.now() <= p._expiresAt) synthesized.push(p);
                            else { allValid = false; break; }
                        }
                        if (allValid && synthesized.length === limit) {
                            console.log(`[Cache Hit] Full synthesis for ${requestKey}`);
                            return synthesized;
                        }
                    }

                    // Partial coverage decision based on ratio + frequency
                    const { ratio, missingRanges, coveredProductIds } = get().getCoverageRatio(baseKey, skip, limit);
                    const freq = get().getRequestFrequency(requestKey);

                    if (ratio >= COVERAGE_THRESHOLD && freq >= FREQ_THRESHOLD) {
                        console.log(`[Partial Synthesis] Coverage=${ratio}, freq=${freq} -> fetching only missing ranges`);
                        // Build cached part
                        const cachedProducts: (Product | null)[] = coveredProductIds.map(pid => {
                            if (pid === null) return null;
                            const p = get().products[pid];
                            return (p && Date.now() <= p._expiresAt) ? p : null;
                        });

                        // Fetch missing ranges in parallel (use API directly, not recursion to avoid loops)
                        const missingFetches = missingRanges.map(async (range) => {
                            const url = buildApiUrl({ ...params, skip: range.skip, limit: range.limit });
                            console.log(`\nURL: ${url}\n`);
                            const res = await fetch(url);
                            if (!res.ok) throw new Error(`HTTP ${res.status}`);
                            const data: ProductsResponse = await res.json();
                            // Cache the new products
                            const ttl = params.search || params.category ? DEFAULT_TTL_MS : LONG_TTL_MS;
                            data.products.forEach(p => get().normalizeAndCacheProduct(p, ttl));
                            // Update interval cache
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
                        // Merge cached and fetched into final ordered array
                        const finalProducts: Product[] = new Array(limit);
                        // Fill cached
                        for (let i = 0; i < limit; i++) {
                            if (cachedProducts[i]) finalProducts[i] = cachedProducts[i]!;
                        }
                        // Fill fetched
                        for (const result of fetchedResults) {
                            const { range, products } = result;
                            for (let j = 0; j < products.length; j++) {
                                const pos = range.skip + j;
                                if (pos >= skip && pos < skip + limit) {
                                    finalProducts[pos - skip] = products[j];
                                }
                            }
                        }
                        // Validate all filled
                        if (finalProducts.every(p => p !== undefined)) {
                            console.log(`[Partial Synthesis] Successfully assembled ${limit} products`);
                            return finalProducts;
                        } else {
                            console.warn(`[Partial Synthesis] Incomplete assembly, fallback to full fetch`);
                            // fall through to full fetch
                        }
                    }
                }

                // ----- Full network fetch (with dedup) -----
                const pending = get().pendingListRequests.get(requestKey);
                if (pending && !forceRefresh) {
                    console.log(`[Dedup] Reusing pending request for ${requestKey}`);
                    const response = await pending.promise;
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
                        // console.log(`\nData: ${data.total}\n`);
                        const ttl = params.search || params.category ? DEFAULT_TTL_MS : LONG_TTL_MS;
                        data.products.forEach((product) => {
                            get().normalizeAndCacheProduct(product, ttl);
                        });
                        const newInterval: IntervalCache = {
                            skip: data.skip,
                            limit: data.limit,
                            productIds: data.products.map(p => p.id),
                            fetchedAt: Date.now(),
                            expiresAt: Date.now() + ttl,
                            total: data.total,
                        };
                        set((state) => {
                            const existingIntervals = state.listCache[baseKey] || [];
                            return {
                                listCache: {
                                    ...state.listCache,
                                    [baseKey]: mergeInterval(existingIntervals, newInterval),
                                },
                                queryMetadata: {
                                    ...state.queryMetadata,
                                    [baseKey]: { lastFullFetch: Date.now(), total: data.total },
                                },
                            };
                        });
                        return data;
                    })
                    .finally(() => {
                        set((state) => ({
                            pendingListRequests: (() => {
                                const newMap = new Map(state.pendingListRequests);
                                newMap.delete(requestKey);
                                return newMap;
                            })(),
                            listLoading: { ...state.listLoading, [requestKey]: false },
                        }));
                    });

                set((state) => ({
                    pendingListRequests: new Map(state.pendingListRequests).set(requestKey, {
                        promise: requestPromise,
                        timestamp: Date.now(),
                    }),
                }));

                try {
                    const response = await requestPromise;
                    return response.products;
                } catch (error) {
                    const errorMessage = error instanceof Error ? error.message : 'Failed to fetch products';
                    set((state) => ({
                        listErrors: { ...state.listErrors, [requestKey]: errorMessage },
                    }));
                    throw error;
                }
            },

            // fetchProductById remains unchanged (same as original)
            fetchProductById: async (id, forceRefresh = false) => {
                if (!forceRefresh) {
                    const cached = get().products[id];
                    if (cached && Date.now() <= cached._expiresAt) {
                        console.log(`[Cache Hit] Product ${id}`);
                        return cached;
                    }
                }
                const pending = get().pendingDetailRequests.get(id);
                if (pending && !forceRefresh) {
                    console.log(`[Dedup] Reusing pending detail request for product ${id}`);
                    return pending.promise;
                }
                set((state) => ({
                    detailLoading: { ...state.detailLoading, [id]: true },
                    detailErrors: { ...state.detailErrors, [id]: null },
                }));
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
                            pendingDetailRequests: (() => {
                                const newMap = new Map(state.pendingDetailRequests);
                                newMap.delete(id);
                                return newMap;
                            })(),
                            detailLoading: { ...state.detailLoading, [id]: false },
                        }));
                    });
                set((state) => ({
                    pendingDetailRequests: new Map(state.pendingDetailRequests).set(id, {
                        promise: requestPromise,
                        timestamp: Date.now(),
                    }),
                }));
                try {
                    return await requestPromise;
                } catch (error) {
                    const errorMessage = error instanceof Error ? error.message : 'Failed to fetch product';
                    set((state) => ({
                        detailErrors: { ...state.detailErrors, [id]: errorMessage },
                    }));
                    throw error;
                }
            },

            // optimisticUpdateProduct, commitOptimisticUpdate unchanged
            optimisticUpdateProduct: async (productId, updates) => {
                const currentProduct = get().products[productId];
                if (!currentProduct) throw new Error(`Product ${productId} not found in cache`);
                const previousState = { ...currentProduct };
                const optimisticProduct: CachedProduct = {
                    ...currentProduct,
                    ...updates,
                    _cachedAt: currentProduct._cachedAt,
                    _expiresAt: currentProduct._expiresAt,
                };
                set((state) => ({
                    products: { ...state.products, [productId]: optimisticProduct },
                    mutationLoading: { ...state.mutationLoading, [productId]: true },
                    mutationErrors: { ...state.mutationErrors, [productId]: null },
                    optimisticUpdates: [
                        ...state.optimisticUpdates,
                        { productId, previousState, updates, timestamp: Date.now() },
                    ],
                }));
                try {
                    const response = await fetch(`${API_BASE}/${productId}`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(updates),
                    });
                    if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
                    const serverProduct: Product = await response.json();
                    get().normalizeAndCacheProduct(serverProduct, LONG_TTL_MS);
                    set((state) => ({
                        optimisticUpdates: state.optimisticUpdates.filter(u => u.productId !== productId),
                        mutationLoading: { ...state.mutationLoading, [productId]: false },
                    }));
                    return serverProduct;
                } catch (error) {
                    const errorMessage = error instanceof Error ? error.message : 'Update failed';
                    set((state) => ({
                        products: { ...state.products, [productId]: previousState },
                        mutationErrors: { ...state.mutationErrors, [productId]: errorMessage },
                        mutationLoading: { ...state.mutationLoading, [productId]: false },
                        optimisticUpdates: state.optimisticUpdates.filter(u => u.productId !== productId),
                    }));
                    throw error;
                }
            },

            commitOptimisticUpdate: (productId, success, serverProduct) => {
                if (success && serverProduct) {
                    get().normalizeAndCacheProduct(serverProduct, LONG_TTL_MS);
                } else {
                    const update = get().optimisticUpdates.find(u => u.productId === productId);
                    if (update) {
                        set((state) => ({
                            products: {
                                ...state.products,
                                [productId]: {
                                    ...update.previousState,
                                    _cachedAt: state.products[productId]._cachedAt,
                                    _expiresAt: state.products[productId]._expiresAt,
                                },
                            },
                            optimisticUpdates: state.optimisticUpdates.filter(u => u.productId !== productId),
                        }));
                    }
                }
            },

            invalidateProduct: (productId) => {
                set((state) => {
                    const newProducts = { ...state.products };
                    delete newProducts[productId];
                    return { products: newProducts };
                });
            },

            invalidateQuery: (baseKey) => {
                set((state) => {
                    const newListCache = { ...state.listCache };
                    delete newListCache[baseKey];
                    const newMetadata = { ...state.queryMetadata };
                    delete newMetadata[baseKey];
                    return { listCache: newListCache, queryMetadata: newMetadata };
                });
            },

            invalidateAll: () => {
                set({
                    products: {},
                    listCache: {},
                    queryMetadata: {},
                    requestFrequency: {},
                    pendingListRequests: new Map(),
                    pendingDetailRequests: new Map(),
                });
            },

            clearErrors: () => {
                set({ listErrors: {}, detailErrors: {}, mutationErrors: {} });
            },

            getCachedProduct: (id) => {
                const product = get().products[id];
                return (product && Date.now() <= product._expiresAt) ? product : null;
            },

            isProductStale: (id) => {
                const product = get().products[id];
                return !product || Date.now() > product._expiresAt;
            },
        }),
        { name: 'ProductStore' }
    )
);

// ==================== Selector Hooks (unchanged) ====================
export const useProductList = (params: ListQueryParams) => {
    const store = useHybridProductStore();
    const baseKey = store.generateBaseKey(params);
    const requestKey = `${baseKey}|skip:${params.skip}|limit:${params.limit}`;
    return {
        products: store.fetchProducts(params),
        isLoading: store.listLoading[requestKey] || false,
        error: store.listErrors[requestKey],
    };
};

export const useProductDetail = (id: number) => {
    const store = useHybridProductStore();
    return {
        product: store.getCachedProduct(id),
        fetchProduct: () => store.fetchProductById(id),
        isLoading: store.detailLoading[id] || false,
        error: store.detailErrors[id],
        isStale: store.isProductStale(id),
    };
};

export const useProductMutation = () => {
    const store = useHybridProductStore();
    return {
        updateProduct: store.optimisticUpdateProduct,
        isLoading: (id: number) => store.mutationLoading[id] || false,
        error: (id: number) => store.mutationErrors[id],
        invalidateProduct: store.invalidateProduct,
        invalidateQuery: store.invalidateQuery,
        invalidateAll: store.invalidateAll,
    };
};