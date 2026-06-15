// simple-product.store.ts — baseline (no hybrid cache) with matching metrics instrumentation
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { Product } from '@/types/product.types';

const API_BASE = '/api/products';

interface PendingRequest {
    promise: Promise<void>;
    timestamp: number;
}

interface PendingDetailRequest {
    promise: Promise<Product>;
    timestamp: number;
}

interface Metrics {
    latencySamples: number[];
    cacheHitLatencies: number[];
    partialSynthesisLatencies: number[];
    networkLatencies: number[];
    clientMaterializationLatencies: number[];

    cacheHitCount: number;
    cacheMissCount: number;
    totalBytesTransferred: number;
    totalBytesRequested: number;
    totalDuplicatedProducts: number;
    uniqueProductsCount: number;

    stalenessWindows: number[];
    optimisticRollbackSuccess: number;
    optimisticRollbackFailure: number;
    crossViewPropagationDelays: number[];

    cacheReadTimes: number[];
    cacheWriteTimes: number[];
    memoryEstimate: number;
    dedupTableSize: number;

    requestWaterfallDepths: number[];
}

interface ProductStoreState {
    products: Record<number, Product>;
    loadingAll: boolean;
    errorAll: string | null;
    loadingDetail: Record<number, boolean>;
    errorDetail: Record<number, string | null>;
    updating: Record<number, boolean>;
    updateError: Record<number, string | null>;
    allProductsLoaded: boolean;

    pendingAllRequest: PendingRequest | null;
    pendingDetailRequests: Map<number, PendingDetailRequest>;

    metrics: Metrics;

    fetchAllProducts: (forceRefresh?: boolean) => Promise<void>;
    fetchProductById: (id: number, forceRefresh?: boolean) => Promise<Product>;
    updateProduct: (id: number, updates: Partial<Product>) => Promise<Product>;
    clearErrors: () => void;
    logMetricsSummary: () => void;
    recordClientMaterialization: (durationMs: number, itemCount: number) => void;
    recordPropagationDelay: (delayMs: number) => void;
    recordWaterfallDepth: (depth: number) => void;
}

const createInitialMetrics = (): Metrics => ({
    latencySamples: [],
    cacheHitLatencies: [],
    partialSynthesisLatencies: [],
    networkLatencies: [],
    clientMaterializationLatencies: [],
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
});

export const useSimpleProductStore = create<ProductStoreState>()(
    devtools(
        (set, get) => ({
            products: {},
            loadingAll: false,
            errorAll: null,
            loadingDetail: {},
            errorDetail: {},
            updating: {},
            updateError: {},
            allProductsLoaded: false,
            pendingAllRequest: null,
            pendingDetailRequests: new Map(),
            metrics: createInitialMetrics(),

            recordClientMaterialization: (durationMs, itemCount) => {
                console.log(`[Performance] CLIENT MATERIALIZATION (${itemCount} items) - ${durationMs.toFixed(2)}ms`);
                set((state) => ({
                    metrics: {
                        ...state.metrics,
                        clientMaterializationLatencies: [...state.metrics.clientMaterializationLatencies, durationMs],
                        latencySamples: [...state.metrics.latencySamples, durationMs],
                    },
                }));
            },

            recordPropagationDelay: (delayMs) => {
                set((state) => ({
                    metrics: {
                        ...state.metrics,
                        crossViewPropagationDelays: [...state.metrics.crossViewPropagationDelays, delayMs],
                    },
                }));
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

            fetchAllProducts: async (forceRefresh = false) => {
                const perfStart = performance.now();
                const requestKey = 'all-products';

                if (!forceRefresh && get().allProductsLoaded && Object.keys(get().products).length > 0) {
                    const duration = performance.now() - perfStart;
                    const count = Object.keys(get().products).length;
                    console.log(`[Performance] MEMORY HIT for ${requestKey} - ${duration.toFixed(2)}ms (${count} products in store)`);
                    get().recordWaterfallDepth(0);
                    set((state) => ({
                        metrics: {
                            ...state.metrics,
                            cacheHitCount: state.metrics.cacheHitCount + 1,
                            latencySamples: [...state.metrics.latencySamples, duration],
                            cacheHitLatencies: [...state.metrics.cacheHitLatencies, duration],
                            totalBytesRequested: state.metrics.totalBytesRequested + count,
                        },
                    }));
                    return;
                }

                const pending = get().pendingAllRequest;
                if (pending && !forceRefresh) {
                    console.log(`[Dedup] Reusing pending request for ${requestKey}`);
                    await pending.promise;
                    const duration = performance.now() - perfStart;
                    set((state) => ({
                        metrics: {
                            ...state.metrics,
                            cacheMissCount: state.metrics.cacheMissCount + 1,
                            latencySamples: [...state.metrics.latencySamples, duration],
                            networkLatencies: [...state.metrics.networkLatencies, duration],
                        },
                    }));
                    return;
                }

                set({ loadingAll: true, errorAll: null });

                const requestPromise = (async () => {
                    const url = `${API_BASE}?limit=1000000&select=id,title,description,category,price,discountPercentage,rating,stock,brand,thumbnail,images`;
                    const res = await fetch(url);
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const data = await res.json();
                    const writeStart = performance.now();
                    const productsMap: Record<number, Product> = {};
                    data.products.forEach((p: Product) => {
                        productsMap[p.id] = p;
                    });
                    const writeDuration = performance.now() - writeStart;
                    set((state) => ({
                        products: productsMap,
                        loadingAll: false,
                        allProductsLoaded: true,
                        metrics: {
                            ...state.metrics,
                            cacheWriteTimes: [...state.metrics.cacheWriteTimes, writeDuration],
                        },
                    }));
                })();

                set({ pendingAllRequest: { promise: requestPromise, timestamp: Date.now() } });

                try {
                    await requestPromise;
                    const duration = performance.now() - perfStart;
                    const count = Object.keys(get().products).length;
                    console.log(`[Performance] NETWORK FETCH for ${requestKey} - ${duration.toFixed(2)}ms (${count} products)`);
                    get().recordWaterfallDepth(1);
                    set((state) => ({
                        metrics: {
                            ...state.metrics,
                            cacheMissCount: state.metrics.cacheMissCount + 1,
                            latencySamples: [...state.metrics.latencySamples, duration],
                            networkLatencies: [...state.metrics.networkLatencies, duration],
                            totalBytesRequested: state.metrics.totalBytesRequested + count,
                            totalBytesTransferred: state.metrics.totalBytesTransferred + count,
                            uniqueProductsCount: count,
                        },
                    }));
                } catch (error) {
                    set({
                        errorAll: error instanceof Error ? error.message : 'Failed to fetch products',
                        loadingAll: false,
                    });
                    throw error;
                } finally {
                    set({ pendingAllRequest: null });
                }
            },

            fetchProductById: async (id, forceRefresh = false) => {
                const perfStart = performance.now();
                const readStart = performance.now();
                const existing = get().products[id];
                const readDuration = performance.now() - readStart;

                if (existing && !forceRefresh) {
                    const duration = performance.now() - perfStart;
                    console.log(`[Performance] MEMORY HIT for product/${id} - ${duration.toFixed(2)}ms`);
                    get().recordWaterfallDepth(0);
                    set((state) => ({
                        metrics: {
                            ...state.metrics,
                            cacheHitCount: state.metrics.cacheHitCount + 1,
                            latencySamples: [...state.metrics.latencySamples, duration],
                            cacheHitLatencies: [...state.metrics.cacheHitLatencies, duration],
                            cacheReadTimes: [...state.metrics.cacheReadTimes, readDuration],
                            totalBytesRequested: state.metrics.totalBytesRequested + 1,
                        },
                    }));
                    return existing;
                }

                const pending = get().pendingDetailRequests.get(id);
                if (pending && !forceRefresh) {
                    console.log(`[Dedup] Reusing pending detail request for product ${id}`);
                    const product = await pending.promise;
                    const duration = performance.now() - perfStart;
                    set((state) => ({
                        metrics: {
                            ...state.metrics,
                            cacheMissCount: state.metrics.cacheMissCount + 1,
                            latencySamples: [...state.metrics.latencySamples, duration],
                            networkLatencies: [...state.metrics.networkLatencies, duration],
                            totalBytesRequested: state.metrics.totalBytesRequested + 1,
                            totalBytesTransferred: state.metrics.totalBytesTransferred + 1,
                        },
                    }));
                    return product;
                }

                set((state) => ({
                    loadingDetail: { ...state.loadingDetail, [id]: true },
                    errorDetail: { ...state.errorDetail, [id]: null },
                }));

                const requestPromise = fetch(`${API_BASE}/${id}`)
                    .then(async (res) => {
                        if (!res.ok) throw new Error(`HTTP ${res.status}`);
                        const product: Product = await res.json();
                        const writeStart = performance.now();
                        set((state) => ({
                            products: { ...state.products, [product.id]: product },
                            loadingDetail: { ...state.loadingDetail, [id]: false },
                        }));
                        const writeDuration = performance.now() - writeStart;
                        set((state) => ({
                            metrics: {
                                ...state.metrics,
                                cacheWriteTimes: [...state.metrics.cacheWriteTimes, writeDuration],
                            },
                        }));
                        return product;
                    })
                    .finally(() => {
                        set((state) => ({
                            pendingDetailRequests: (() => {
                                const m = new Map(state.pendingDetailRequests);
                                m.delete(id);
                                return m;
                            })(),
                            loadingDetail: { ...state.loadingDetail, [id]: false },
                        }));
                    });

                set((state) => ({
                    pendingDetailRequests: new Map(state.pendingDetailRequests).set(id, {
                        promise: requestPromise,
                        timestamp: Date.now(),
                    }),
                }));

                try {
                    const product = await requestPromise;
                    const duration = performance.now() - perfStart;
                    console.log(`[Performance] NETWORK FETCH for product/${id} - ${duration.toFixed(2)}ms`);
                    get().recordWaterfallDepth(1);
                    set((state) => ({
                        metrics: {
                            ...state.metrics,
                            cacheMissCount: state.metrics.cacheMissCount + 1,
                            latencySamples: [...state.metrics.latencySamples, duration],
                            networkLatencies: [...state.metrics.networkLatencies, duration],
                            totalBytesRequested: state.metrics.totalBytesRequested + 1,
                            totalBytesTransferred: state.metrics.totalBytesTransferred + 1,
                        },
                    }));
                    return product;
                } catch (error) {
                    set((state) => ({
                        errorDetail: {
                            ...state.errorDetail,
                            [id]: error instanceof Error ? error.message : 'Failed to fetch product',
                        },
                        loadingDetail: { ...state.loadingDetail, [id]: false },
                    }));
                    throw error;
                }
            },

            updateProduct: async (id, updates) => {
                const mutationStart = performance.now();
                const previousProduct = get().products[id];
                if (!previousProduct) throw new Error(`Product ${id} not found in store`);

                set((state) => ({
                    updating: { ...state.updating, [id]: true },
                    updateError: { ...state.updateError, [id]: null },
                }));

                try {
                    const res = await fetch(`${API_BASE}/${id}`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(updates),
                    });
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const updatedProduct: Product = await res.json();

                    const writeStart = performance.now();
                    set((state) => ({
                        products: { ...state.products, [id]: updatedProduct },
                        updating: { ...state.updating, [id]: false },
                    }));
                    const writeDuration = performance.now() - writeStart;

                    const staleness = performance.now() - mutationStart;
                    console.log(`[Consistency] Mutation confirmed for product/${id} after ${staleness.toFixed(2)}ms (no optimistic update)`);
                    set((state) => ({
                        metrics: {
                            ...state.metrics,
                            stalenessWindows: [...state.metrics.stalenessWindows, staleness],
                            optimisticRollbackSuccess: state.metrics.optimisticRollbackSuccess + 1,
                            cacheWriteTimes: [...state.metrics.cacheWriteTimes, writeDuration],
                        },
                    }));
                    return updatedProduct;
                } catch (error) {
                    set((state) => ({
                        updateError: {
                            ...state.updateError,
                            [id]: error instanceof Error ? error.message : 'Update failed',
                        },
                        updating: { ...state.updating, [id]: false },
                    }));
                    set((state) => ({
                        metrics: {
                            ...state.metrics,
                            optimisticRollbackFailure: state.metrics.optimisticRollbackFailure + 1,
                        },
                    }));
                    throw error;
                }
            },

            clearErrors: () => {
                set({ errorAll: null, errorDetail: {}, updateError: {} });
            },

            logMetricsSummary: () => {
                const m = get().metrics;
                const p50 = (arr: number[]) => arr.sort((a, b) => a - b)[Math.floor(arr.length * 0.5)] || 0;
                const p95 = (arr: number[]) => arr.sort((a, b) => a - b)[Math.floor(arr.length * 0.95)] || 0;
                const p99 = (arr: number[]) => arr.sort((a, b) => a - b)[Math.floor(arr.length * 0.99)] || 0;
                const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / (arr.length || 1);

                console.group('📊 Performance Metrics (Simple / No-Cache Baseline)');
                console.log(`P50 Latency: ${p50(m.latencySamples).toFixed(2)}ms`);
                console.log(`P95 Latency: ${p95(m.latencySamples).toFixed(2)}ms`);
                console.log(`P99 Latency: ${p99(m.latencySamples).toFixed(2)}ms`);
                console.log(`Memory Hit P95: ${p95(m.cacheHitLatencies).toFixed(2)}ms`);
                console.log(`Partial Synth P95: N/A (baseline has no synthesis)`);
                console.log(`Network P95: ${p95(m.networkLatencies).toFixed(2)}ms`);
                console.log(`Client Materialization P95: ${p95(m.clientMaterializationLatencies).toFixed(2)}ms`);
                const avgWaterfall = avg(m.requestWaterfallDepths);
                console.log(`Avg Request Waterfall Depth: ${avgWaterfall.toFixed(2)} network call(s) per action`);
                console.groupEnd();

                console.group('📈 Efficiency Metrics (Simple / No-Cache Baseline)');
                const totalReqs = m.cacheHitCount + m.cacheMissCount;
                const hitRatio = totalReqs ? m.cacheHitCount / totalReqs : 0;
                console.log(`Memory Hit Ratio (by request): ${(hitRatio * 100).toFixed(1)}% (${m.cacheHitCount} hits / ${totalReqs} reqs)`);
                const byteHitRatio = m.totalBytesRequested ? 1 - m.totalBytesTransferred / m.totalBytesRequested : 0;
                console.log(`Memory Hit Ratio (by bytes): ${(byteHitRatio * 100).toFixed(1)}% (saved ${m.totalBytesRequested - m.totalBytesTransferred} product-units)`);
                const redundancyElimination = m.totalBytesRequested ? 1 - m.totalBytesTransferred / m.totalBytesRequested : 0;
                console.log(`Redundancy Elimination Rate: ${(redundancyElimination * 100).toFixed(1)}% (no range synthesis)`);
                const uniqueCount = Object.keys(get().products).length;
                console.log(`Normalization Gain: 0.0% (flat store, ${uniqueCount} unique entities, no shared refs)`);
                console.groupEnd();

                console.group('🔄 Consistency Metrics (Simple / No-Cache Baseline)');
                console.log(`Avg Staleness Window: ${avg(m.stalenessWindows).toFixed(2)}ms (server round-trip, no optimistic UI)`);
                const rollbackTotal = m.optimisticRollbackSuccess + m.optimisticRollbackFailure;
                const rollbackSuccessRate = rollbackTotal
                    ? m.optimisticRollbackSuccess / rollbackTotal
                    : 1;
                console.log(`Update Success Rate: ${(rollbackSuccessRate * 100).toFixed(1)}% (no optimistic rollback path)`);
                console.log(`Cross-View Propagation Delay (avg): ${avg(m.crossViewPropagationDelays).toFixed(2)}ms`);
                console.groupEnd();

                console.group('⚙️ Overhead Metrics (Simple / No-Cache Baseline)');
                console.log(`Memory Read Overhead (avg): ${avg(m.cacheReadTimes).toFixed(3)}ms`);
                console.log(`Memory Write Overhead (avg): ${avg(m.cacheWriteTimes).toFixed(3)}ms`);
                const productsSize = uniqueCount * 500;
                const totalMem = productsSize;
                console.log(`Estimated Memory Overhead: ~${(totalMem / 1024).toFixed(1)} KB (products map only)`);
                const dedupSize = (get().pendingAllRequest ? 1 : 0) + get().pendingDetailRequests.size;
                console.log(`Deduplication Table Size: ${dedupSize} entries`);
                console.groupEnd();
            },
        }),
        { name: 'SimpleProductStore' }
    )
);
