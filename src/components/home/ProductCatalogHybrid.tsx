"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useHybridProductStore } from "@/store/hybrid-product.store";
import { PRODUCT_CATEGORIES, ListQueryParams } from "@/types/product.types";
import Image from "next/image";

// ============================================================
// ProductList Component (the main product manager with sliding view)
// ============================================================

const ProductCatalogHybrid: React.FC = () => {
    const [selectedProductId, setSelectedProductId] = useState<number | null>(null);

    const handleCloseDetail = () => setSelectedProductId(null);
    const handleSelectProduct = (id: number) => setSelectedProductId(id);

    return (
        <div className="w-full px-4 py-6 bg-white rounded-xl shadow-sm overflow-hidden border border-neutral-200">
            <div className="relative overflow-hidden rounded-lg">
                <div
                    className={`
            flex transition-transform duration-300 ease-out
            ${selectedProductId !== null ? "-translate-x-full" : "translate-x-0"}
          `}
                >
                    {/* List View – takes full width of parent */}
                    <div className="w-full shrink-0">
                        <ProductListView onSelectProduct={handleSelectProduct} />
                    </div>
                    {/* Detail View – takes full width of parent */}
                    <div className="w-full shrink-0">
                        {selectedProductId !== null && (
                            <ProductDetailView
                                productId={selectedProductId}
                                onClose={handleCloseDetail}
                            />
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

// ============================================================
// Product List View (table, filters, pagination)
// ============================================================

interface ProductListViewProps {
    onSelectProduct: (id: number) => void;
}

const ProductListView: React.FC<ProductListViewProps> = ({ onSelectProduct }) => {
    // Select only stable, individual pieces of the store.
    const {
        // queryMetadata,
        // listCache,
        fetchProducts: fetchProductsAction,
        generateBaseKey,
        getCachedProduct
    } = useHybridProductStore();

    const [search, setSearch] = useState("");
    const [category, setCategory] = useState<string>("");
    const [sortBy, setSortBy] = useState<"title" | "price" | "rating" | "stock" | "">("");
    const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
    const [limit, setLimit] = useState(10);
    const [currentPage, setCurrentPage] = useState(1);

    const [productIds, setProductIds] = useState<number[]>([]);
    const [totalProducts, setTotalProducts] = useState(0);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const skip = (currentPage - 1) * limit;

    const buildQueryParams = useCallback((): ListQueryParams => {
        const params: ListQueryParams = { limit, skip };
        if (search.trim()) params.search = search.trim();
        if (category) params.category = category;
        if (sortBy) {
            params.sortBy = sortBy;
            params.order = sortOrder;
        }
        return params;
    }, [limit, skip, search, category, sortBy, sortOrder]);

    const baseKey = useMemo(() => {
        const { category: cat, search: srch, sortBy: srt, order: ord } = buildQueryParams();
        return generateBaseKey({ category: cat, search: srch, sortBy: srt, order: ord });
    }, [buildQueryParams, generateBaseKey]);

    // Fetch products with cleanup to avoid state updates on unmounted component
    const fetchProducts = useCallback(async () => {
        const params = buildQueryParams();
        setIsLoading(true);
        setError(null);
        try {
            const products = await fetchProductsAction(params);
            const ids = products.map((p) => p.id);
            setProductIds(ids);

            // ✅ Get fresh store state after async update
            const freshState = useHybridProductStore.getState();
            const metadataTotal = freshState.queryMetadata[baseKey]?.total;
            if (metadataTotal !== undefined) {
                setTotalProducts(metadataTotal);
            } else {
                const intervals = freshState.listCache[baseKey] || [];
                const anyTotal = intervals[0]?.total;
                if (anyTotal) setTotalProducts(anyTotal);
                else setTotalProducts(ids.length);
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : "Failed to load products";
            setError(msg);
        } finally {
            setIsLoading(false);
        }
    }, [buildQueryParams, fetchProductsAction, baseKey]);

    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        const doFetch = async () => {
            if (!mountedRef.current) return;
            await fetchProducts();
        };
        doFetch();
        return () => {
            mountedRef.current = false;
        };
    }, [fetchProducts]);

    const totalPages = Math.ceil(totalProducts / limit);
    const canPrev = currentPage > 1;
    const canNext = currentPage < totalPages;

    const goToPrevPage = () => {
        if (canPrev) setCurrentPage((prev) => prev - 1);
    };
    const goToNextPage = () => {
        if (canNext) setCurrentPage((prev) => prev + 1);
    };

    const limitOptions = [5, 10, 20, 50];
    const sortOptions = [
        { value: "", label: "Default" },
        { value: "title", label: "Title" },
        { value: "price", label: "Price" },
        { value: "rating", label: "Rating" },
        { value: "stock", label: "Stock" },
    ];

    const clearFilters = () => {
        setSearch("");
        setCategory("");
        setSortBy("");
        setSortOrder("asc");
        setLimit(10);
        setCurrentPage(1);
    };

    const getProduct = (id: number) => getCachedProduct(id);

    if (isLoading && productIds.length === 0) {
        return (
            <div className="p-6 space-y-6">
                <div className="animate-pulse space-y-4">
                    <div className="h-10 bg-neutral-100 rounded w-full" />
                    <div className="h-64 bg-neutral-50 rounded border border-neutral-200" />
                    <div className="h-10 bg-neutral-100 rounded w-40 mx-auto" />
                </div>
            </div>
        );
    }

    return (
        <div className="p-4 md:p-6 space-y-6">
            <div className="flex flex-wrap justify-between items-center gap-3 border-b border-neutral-200 pb-4">
                <h2 className="text-xl font-semibold text-neutral-900 tracking-tight">
                    📦 Product Catalog
                </h2>
                <div className="text-xs text-neutral-500 bg-neutral-50 px-3 py-1 rounded-full border border-neutral-200">
                    Hybrid Caching • Smart Synthesis
                </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
                <div className="space-y-1">
                    <label className="text-xs font-medium text-neutral-600 uppercase tracking-wider">
                        Search
                    </label>
                    <input
                        type="text"
                        value={search}
                        onChange={(e) => {
                            setSearch(e.target.value);
                            setCurrentPage(1);
                        }}
                        placeholder="Search products..."
                        className="w-full px-3 py-2 border border-neutral-300 rounded-md bg-white text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-1 focus:ring-neutral-400 text-sm"
                    />
                </div>
                <div className="space-y-1">
                    <label className="text-xs font-medium text-neutral-600 uppercase tracking-wider">
                        Category
                    </label>
                    <select
                        value={category}
                        onChange={(e) => {
                            setCategory(e.target.value);
                            setCurrentPage(1);
                        }}
                        className="w-full px-3 py-2 border border-neutral-300 rounded-md bg-white text-neutral-900 text-sm focus:ring-1 focus:ring-neutral-400"
                    >
                        <option value="">All Categories</option>
                        {PRODUCT_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                                {cat.replace(/-/g, " ")}
                            </option>
                        ))}
                    </select>
                </div>
                <div className="space-y-1">
                    <label className="text-xs font-medium text-neutral-600 uppercase tracking-wider">
                        Sort by
                    </label>
                    <select
                        value={sortBy}
                        onChange={(e) => {
                            setSortBy(e.target.value as "title" | "price" | "rating" | "stock" | "");
                            setCurrentPage(1);
                        }}
                        className="w-full px-3 py-2 border border-neutral-300 rounded-md bg-white text-neutral-900 text-sm"
                    >
                        {sortOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                                {opt.label}
                            </option>
                        ))}
                    </select>
                </div>
                <div className="space-y-1">
                    <label className="text-xs font-medium text-neutral-600 uppercase tracking-wider">
                        Order
                    </label>
                    <select
                        value={sortOrder}
                        onChange={(e) => {
                            setSortOrder(e.target.value as "asc" | "desc");
                            setCurrentPage(1);
                        }}
                        disabled={!sortBy}
                        className={`w-full px-3 py-2 border rounded-md text-sm ${!sortBy
                            ? "bg-neutral-100 text-neutral-400 border-neutral-200"
                            : "bg-white text-neutral-900 border-neutral-300"
                            }`}
                    >
                        <option value="asc">Ascending</option>
                        <option value="desc">Descending</option>
                    </select>
                </div>
                <div className="space-y-1">
                    <label className="text-xs font-medium text-neutral-600 uppercase tracking-wider">
                        Per page
                    </label>
                    <select
                        value={limit}
                        onChange={(e) => {
                            setLimit(Number(e.target.value));
                            setCurrentPage(1);
                        }}
                        className="w-full px-3 py-2 border border-neutral-300 rounded-md bg-white text-neutral-900 text-sm"
                    >
                        {limitOptions.map((lim) => (
                            <option key={lim} value={lim}>
                                {lim} items
                            </option>
                        ))}
                    </select>
                </div>
            </div>

            {(search || category || sortBy) && (
                <div className="flex justify-end">
                    <button
                        onClick={clearFilters}
                        className="text-xs text-neutral-500 hover:text-neutral-900 underline underline-offset-2 transition"
                    >
                        Clear all filters
                    </button>
                </div>
            )}

            {error && (
                <div className="bg-neutral-100 border-l-4 border-neutral-700 text-neutral-800 p-3 rounded text-sm">
                    ⚠️ {error}
                </div>
            )}

            <div className="overflow-x-auto border border-neutral-200 rounded-lg bg-white">
                <table className="min-w-full divide-y divide-neutral-200">
                    <thead className="bg-neutral-50">
                        <tr>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 uppercase tracking-wider">
                                ID
                            </th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 uppercase tracking-wider">
                                Product
                            </th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 uppercase tracking-wider">
                                Category
                            </th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 uppercase tracking-wider">
                                Price
                            </th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 uppercase tracking-wider">
                                Discount
                            </th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 uppercase tracking-wider">
                                Rating
                            </th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 uppercase tracking-wider">
                                Stock
                            </th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-neutral-600 uppercase tracking-wider">
                                Brand
                            </th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 bg-white">
                        {productIds.length === 0 && !isLoading ? (
                            <tr>
                                <td colSpan={8} className="px-4 py-12 text-center text-neutral-400 text-sm">
                                    No products found. Try adjusting filters.
                                </td>
                            </tr>
                        ) : (
                            productIds.map((pid) => {
                                const product = getProduct(pid);
                                if (!product) return null;
                                return (
                                    <tr
                                        key={product.id}
                                        onClick={() => onSelectProduct(product.id)}
                                        className="cursor-pointer transition hover:bg-neutral-50 group"
                                    >
                                        <td className="px-4 py-3 text-sm text-neutral-500 font-mono">
                                            {product.id}
                                        </td>
                                        <td className="px-4 py-3">
                                            <div className="flex items-center gap-3">
                                                <Image
                                                    src={product.thumbnail}
                                                    alt={product.title}
                                                    className="w-10 h-10 rounded-md object-cover grayscale border border-neutral-200"
                                                    width={100}
                                                    height={100}
                                                    loading="lazy"
                                                />
                                                <span className="font-medium text-neutral-800 group-hover:text-neutral-900 line-clamp-1">
                                                    {product.title}
                                                </span>
                                            </div>
                                        </td>
                                        <td className="px-4 py-3 text-sm text-neutral-600">
                                            {product.category?.replace(/-/g, " ") || "—"}
                                        </td>
                                        <td className="px-4 py-3 text-sm text-neutral-900 font-medium">
                                            ${product.price.toFixed(2)}
                                        </td>
                                        <td className="px-4 py-3 text-sm text-neutral-600">
                                            {product.discountPercentage}%
                                        </td>
                                        <td className="px-4 py-3 text-sm text-neutral-600">
                                            ⭐ {product.rating.toFixed(1)}
                                        </td>
                                        <td className="px-4 py-3 text-sm text-neutral-600">
                                            {product.stock} units
                                        </td>
                                        <td className="px-4 py-3 text-sm text-neutral-500">
                                            {product.brand || "—"}
                                        </td>
                                    </tr>
                                );
                            })
                        )}
                        {isLoading && productIds.length > 0 && (
                            <tr>
                                <td colSpan={8} className="px-4 py-4 text-center text-neutral-400 text-sm">
                                    <div className="flex justify-center gap-1">Refreshing...</div>
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            {totalProducts > 0 && (
                <div className="flex flex-col sm:flex-row justify-between items-center gap-3 pt-2 border-t border-neutral-100">
                    <div className="text-sm text-neutral-500">
                        Showing {skip + 1} - {Math.min(skip + limit, totalProducts)} of {totalProducts}{" "}
                        products
                    </div>
                    <div className="flex gap-2">
                        <button
                            onClick={goToPrevPage}
                            disabled={!canPrev}
                            className={`px-3 py-1.5 text-sm font-medium rounded-md border transition ${canPrev
                                ? "bg-white border-neutral-300 text-neutral-700 hover:bg-neutral-50"
                                : "bg-neutral-50 border-neutral-200 text-neutral-400 cursor-not-allowed"
                                }`}
                        >
                            ← Previous
                        </button>
                        <span className="px-3 py-1.5 text-sm bg-neutral-100 text-neutral-700 rounded-md">
                            Page {currentPage} / {totalPages || 1}
                        </span>
                        <button
                            onClick={goToNextPage}
                            disabled={!canNext}
                            className={`px-3 py-1.5 text-sm font-medium rounded-md border transition ${canNext
                                ? "bg-white border-neutral-300 text-neutral-700 hover:bg-neutral-50"
                                : "bg-neutral-50 border-neutral-200 text-neutral-400 cursor-not-allowed"
                                }`}
                        >
                            Next →
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

// ============================================================
// Product Detail View (full product info + editable title)
// ============================================================

interface ProductDetailViewProps {
    productId: number;
    onClose: () => void;
}

const ProductDetailView: React.FC<ProductDetailViewProps> = ({ productId, onClose }) => {
    const {
        products,
        detailLoading,
        fetchProductById,
        isProductStale,
        optimisticUpdateProduct
    } = useHybridProductStore();

    const cachedProduct = products[productId];
    const isLoadingDetail = detailLoading[productId] || false;

    const [editedTitle, setEditedTitle] = useState(cachedProduct?.title ?? "");
    const [isUpdating, setIsUpdating] = useState(false);
    const [updateError, setUpdateError] = useState<string | null>(null);
    const [updateSuccess, setUpdateSuccess] = useState(false);

    const product = cachedProduct ?? null;

    // Sync local title when product loads
    useEffect(() => {
        if (product) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setEditedTitle(product.title);
        }
    }, [product]);  // ← only depends on product

    // Fetch fresh product if needed (with cleanup)
    useEffect(() => {
        let active = true;

        const fetchIfNeeded = async () => {
            if (!product || isProductStale(productId)) {
                try {
                    await fetchProductById(productId);
                } catch (err) {
                    if (active) console.warn("detail fetch", err);
                }
            }
        };

        fetchIfNeeded();

        return () => {
            active = false;
        };
    }, [fetchProductById, isProductStale, product, productId]);

    // Fetch fresh product if needed (with cleanup)
    useEffect(() => {
        let active = true;
        const fetchIfNeeded = async () => {
            if (!product || isProductStale(productId)) {
                try {
                    await fetchProductById(productId);
                } catch (err) {
                    if (active) console.warn("detail fetch", err);
                }
            }
        };
        fetchIfNeeded();
        return () => {
            active = false;
        };
    }, [productId, product, fetchProductById, isProductStale]);

    const handleUpdateTitle = async () => {
        if (!product) return;
        if (!editedTitle.trim()) {
            setUpdateError("Title cannot be empty");
            return;
        }
        if (editedTitle === product.title) {
            setUpdateSuccess(false);
            setUpdateError(null);
            return;
        }

        setIsUpdating(true);
        setUpdateError(null);
        setUpdateSuccess(false);

        try {
            const updatedProduct = await optimisticUpdateProduct(productId, { title: editedTitle });
            setUpdateSuccess(true);
            setTimeout(() => setUpdateSuccess(false), 2000);
            console.log(`[DetailView] Product ${productId} updated to: ${updatedProduct.title}`);
        } catch (err) {
            const msg = err instanceof Error ? err.message : "Update failed";
            setUpdateError(msg);
        } finally {
            setIsUpdating(false);
        }
    };

    if (!product && isLoadingDetail) {
        return (
            <div className="p-6 h-full flex flex-col justify-center items-center">
                <div className="animate-pulse space-y-4 w-full max-w-md">
                    <div className="h-8 bg-neutral-100 rounded w-3/4 mx-auto" />
                    <div className="h-64 bg-neutral-50 rounded border border-neutral-200" />
                    <div className="h-10 bg-neutral-100 rounded w-1/2 mx-auto" />
                </div>
            </div>
        );
    }

    if (!product && !isLoadingDetail) {
        return (
            <div className="p-6 text-center">
                <p className="text-neutral-500">Product not available.</p>
                <button
                    onClick={onClose}
                    className="mt-4 px-4 py-2 bg-neutral-900 text-white rounded-md hover:bg-neutral-800 text-sm"
                >
                    Back to Catalog
                </button>
            </div>
        );
    }

    if (!product) return null;

    return (
        <div className="p-4 md:p-6 h-full overflow-y-auto bg-white">
            <div className="flex items-center gap-3 border-b border-neutral-200 pb-4 mb-5">
                <button
                    onClick={onClose}
                    className="inline-flex items-center gap-1 text-neutral-600 hover:text-neutral-900 transition text-sm font-medium"
                >
                    ← Back to list
                </button>
                <div className="h-5 w-px bg-neutral-300" />
                <span className="text-sm text-neutral-400">Product details</span>
            </div>

            <div className="max-w-3xl mx-auto space-y-6">
                <div className="bg-neutral-50 rounded-xl border border-neutral-200 overflow-hidden">
                    <Image
                        src={product.thumbnail}
                        alt={product.title}
                        className="w-full h-64 object-cover grayscale"
                        width={640}
                        height={384}
                    />
                    {product.images && product.images.length > 0 && (
                        <div className="flex gap-2 p-3 border-t border-neutral-200 overflow-x-auto">
                            {product.images.slice(0, 4).map((img, idx) => (
                                <Image
                                    key={idx}
                                    src={img}
                                    alt="detail"
                                    width={128}
                                    height={128}
                                    className="w-16 h-16 object-cover rounded border border-neutral-200 grayscale"
                                />
                            ))}
                        </div>
                    )}
                </div>

                <div className="bg-white border border-neutral-200 rounded-lg p-5 space-y-3">
                    <label className="block text-xs font-semibold text-neutral-500 uppercase tracking-wider">
                        Product Title (editable)
                    </label>
                    <div className="flex flex-col sm:flex-row gap-3">
                        <input
                            type="text"
                            value={editedTitle}
                            onChange={(e) => setEditedTitle(e.target.value)}
                            className="flex-1 px-3 py-2 border border-neutral-300 rounded-md bg-white text-neutral-900 focus:outline-none focus:ring-1 focus:ring-neutral-500 text-base"
                        />
                        <button
                            onClick={handleUpdateTitle}
                            disabled={isUpdating || editedTitle === product.title}
                            className={`px-5 py-2 rounded-md text-sm font-medium transition ${isUpdating || editedTitle === product.title
                                ? "bg-neutral-200 text-neutral-400 cursor-not-allowed"
                                : "bg-neutral-900 text-white hover:bg-neutral-800"
                                }`}
                        >
                            {isUpdating ? "Updating..." : "Update Title"}
                        </button>
                    </div>
                    {updateError && (
                        <div className="text-sm text-red-600 bg-red-50 p-2 rounded border border-red-200">
                            ⚠️ {updateError}
                        </div>
                    )}
                    {updateSuccess && (
                        <div className="text-sm text-neutral-700 bg-neutral-100 p-2 rounded border border-neutral-300">
                            ✓ Title updated successfully!
                        </div>
                    )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <InfoRow label="Category" value={product.category?.replace(/-/g, " ") || "—"} />
                    <InfoRow label="Brand" value={product.brand || "—"} />
                    <InfoRow label="Price" value={`$${product.price.toFixed(2)}`} />
                    <InfoRow label="Discount" value={`${product.discountPercentage}%`} />
                    <InfoRow label="Rating" value={`⭐ ${product.rating.toFixed(1)} / 5`} />
                    <InfoRow label="Stock" value={`${product.stock} units`} />
                    <InfoRow label="SKU" value={product.sku || "—"} />
                    <InfoRow label="Return Policy" value={product.returnPolicy || "—"} />
                </div>

                <div className="border-t border-neutral-100 pt-4">
                    <h4 className="text-sm font-semibold text-neutral-700 mb-2">Description</h4>
                    <p className="text-neutral-600 text-sm leading-relaxed">{product.description}</p>
                </div>

                {product.meta && (
                    <div className="bg-neutral-50 rounded-md p-4 text-xs text-neutral-500 border border-neutral-200">
                        <span>Created: {new Date(product.meta.createdAt).toLocaleDateString()}</span> •
                        <span className="ml-2">Barcode: {product.meta.barcode}</span>
                    </div>
                )}
            </div>
        </div>
    );
};

const InfoRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
    <div className="flex justify-between items-center border-b border-neutral-100 pb-2">
        <span className="text-xs font-medium text-neutral-500 uppercase tracking-wide">
            {label}
        </span>
        <span className="text-sm text-neutral-800">{value}</span>
    </div>
);

export default ProductCatalogHybrid;