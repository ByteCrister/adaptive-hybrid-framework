// simple-product.store.ts
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { Product } from '@/types/product.types';

// const API_BASE = 'https://dummyjson.com/products';
const API_BASE = '/api/products';

interface ProductStoreState {
    products: Record<number, Product>;
    loadingAll: boolean;
    errorAll: string | null;
    loadingDetail: Record<number, boolean>;
    errorDetail: Record<number, string | null>;
    updating: Record<number, boolean>;
    updateError: Record<number, string | null>;

    fetchAllProducts: () => Promise<void>;
    fetchProductById: (id: number) => Promise<Product>;
    updateProduct: (id: number, updates: Partial<Product>) => Promise<Product>;
    clearErrors: () => void;
}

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

            fetchAllProducts: async () => {
                // Skip if already loading or products already loaded
                if (get().loadingAll) return;

                set({ loadingAll: true, errorAll: null });

                try {
                    // Fetch all products with a high limit (DummyJSON has exactly 100 products)
                    const url = `${API_BASE}?limit=1000000&select=id,title,description,category,price,discountPercentage,rating,stock,brand,thumbnail,images`;
                    const res = await fetch(url);
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const data = await res.json();
                    const productsMap: Record<number, Product> = {};
                    data.products.forEach((p: Product) => {
                        productsMap[p.id] = p;
                    });
                    set({ products: productsMap, loadingAll: false });
                } catch (error) {
                    set({
                        errorAll: error instanceof Error ? error.message : 'Failed to fetch products',
                        loadingAll: false,
                    });
                }
            },

            fetchProductById: async (id: number) => {
                // If we already have the product, return it immediately
                const existing = get().products[id];
                if (existing) return existing;

                set((state) => ({
                    loadingDetail: { ...state.loadingDetail, [id]: true },
                    errorDetail: { ...state.errorDetail, [id]: null },
                }));

                try {
                    const res = await fetch(`${API_BASE}/${id}`);
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const product: Product = await res.json();
                    set((state) => ({
                        products: { ...state.products, [product.id]: product },
                        loadingDetail: { ...state.loadingDetail, [id]: false },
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

            updateProduct: async (id: number, updates: Partial<Product>) => {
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

                    set((state) => ({
                        products: { ...state.products, [id]: updatedProduct },
                        updating: { ...state.updating, [id]: false },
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
                    throw error;
                }
            },

            clearErrors: () => {
                set({ errorAll: null, errorDetail: {}, updateError: {} });
            },
        }),
        { name: 'SimpleProductStore' }
    )
);