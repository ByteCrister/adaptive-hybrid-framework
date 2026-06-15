// ProductCatalogSimple.tsx
"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { useSimpleProductStore } from "@/store/simple-product.store";
import { PRODUCT_CATEGORIES } from "@/types/product.types";
import Image from "next/image";

// Helper to get a valid image src or a placeholder
const getValidImageSrc = (src?: string): string => {
  if (src && src.trim() !== "") return src;
  // Data URI placeholder (gray rectangle with "No image" text)
  return "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='100' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' fill='%23f0f0f0'/%3E%3Ctext x='50' y='50' font-size='12' text-anchor='middle' dy='.3em' fill='%23999'%3ENo image%3C/text%3E%3C/svg%3E";
};

// ============================================================
// Main Component (sliding view)
// ============================================================
const ProductCatalogSimple: React.FC = () => {
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null);

  const handleCloseDetail = () => setSelectedProductId(null);
  const handleSelectProduct = (id: number) => setSelectedProductId(id);

  return (
    <div className="w-full px-4 py-6 bg-white rounded-xl shadow-sm overflow-hidden border border-neutral-200">
      <div className="relative overflow-hidden rounded-lg">
        <div
          className={`flex transition-transform duration-300 ease-out ${selectedProductId !== null ? "-translate-x-full" : "translate-x-0"
            }`}
        >
          {/* List View */}
          <div className="w-full shrink-0">
            <ProductListView onSelectProduct={handleSelectProduct} />
          </div>
          {/* Detail View */}
          <div className="w-full shrink-0">
            {selectedProductId !== null && (
              <ProductDetailView productId={selectedProductId} onClose={handleCloseDetail} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================
// Product List View (client-side filtering, sorting, pagination)
// ============================================================
interface ProductListViewProps {
  onSelectProduct: (id: number) => void;
}

const ProductListView: React.FC<ProductListViewProps> = ({ onSelectProduct }) => {
  const products = useSimpleProductStore((s) => s.products);
  const loadingAll = useSimpleProductStore((s) => s.loadingAll);
  const errorAll = useSimpleProductStore((s) => s.errorAll);
  const fetchAllProducts = useSimpleProductStore((s) => s.fetchAllProducts);
  const logMetricsSummary = useSimpleProductStore((s) => s.logMetricsSummary);
  const recordClientMaterialization = useSimpleProductStore((s) => s.recordClientMaterialization);

  // Local state for UI controls
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>("");
  const [sortBy, setSortBy] = useState<"title" | "price" | "rating" | "stock" | "">("");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);

  const firstPaintLoggedRef = useRef(false);
  const ttiLoggedRef = useRef(false);
  // eslint-disable-next-line react-hooks/purity
  const mountTimeRef = useRef<number>(performance.now());
  const requestStartRef = useRef<number>(0);

  // Fetch all products once on mount
  useEffect(() => {
    requestStartRef.current = performance.now();
    const hadInMemoryData = Object.keys(useSimpleProductStore.getState().products).length > 0;
    fetchAllProducts().then(() => {
      const uiUpdateTime = performance.now();
      console.log(`[UI Latency] Products rendered after ${(uiUpdateTime - requestStartRef.current).toFixed(2)}ms`);

      if (!firstPaintLoggedRef.current && hadInMemoryData) {
        const fpTime = performance.now() - mountTimeRef.current;
        console.log(`[First Paint with Cached Data] ${fpTime.toFixed(2)}ms after mount (in-memory store hit)`);
        firstPaintLoggedRef.current = true;
      }
    }).catch(() => { /* error handled in store */ });
  }, [fetchAllProducts]);

  // Convert products object to array for filtering
  const allProductsArray = useMemo(() => Object.values(products), [products]);

  // Apply search (title or description) and category filter
  const filteredProducts = useMemo(() => {
    let result = [...allProductsArray];

    if (search.trim()) {
      const term = search.trim().toLowerCase();
      result = result.filter(
        (p) =>
          p.title.toLowerCase().includes(term) || p.description.toLowerCase().includes(term)
      );
    }

    if (category) {
      result = result.filter((p) => p.category === category);
    }

    return result;
  }, [allProductsArray, search, category]);

  // Apply sorting
  const sortedProducts = useMemo(() => {
    if (!sortBy) return filteredProducts;

    return [...filteredProducts].sort((a, b) => {
      let aVal = a[sortBy];
      let bVal = b[sortBy];
      if (typeof aVal === "string") aVal = aVal.toLowerCase();
      if (typeof bVal === "string") bVal = bVal.toLowerCase();
      if (aVal < bVal) return sortOrder === "asc" ? -1 : 1;
      if (aVal > bVal) return sortOrder === "asc" ? 1 : -1;
      return 0;
    });
  }, [filteredProducts, sortBy, sortOrder]);

  // Pagination
  const totalProducts = sortedProducts.length;
  const totalPages = Math.ceil(totalProducts / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const paginatedProducts = sortedProducts.slice(startIndex, startIndex + itemsPerPage);

  // Reset page when filters change
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCurrentPage(1);
  }, [search, category, sortBy, sortOrder, itemsPerPage]);

  // Client-side filter/sort/pagination materialization latency
  useEffect(() => {
    if (loadingAll || allProductsArray.length === 0) return;
    const materializeStart = performance.now();
    const count = paginatedProducts.length;
    requestAnimationFrame(() => {
      const duration = performance.now() - materializeStart;
      console.log(`[UI Latency] Page view materialized (${count} items) after ${duration.toFixed(2)}ms`);
      recordClientMaterialization(duration, count);
    });
  }, [search, category, sortBy, sortOrder, itemsPerPage, currentPage, loadingAll, allProductsArray.length, paginatedProducts.length, recordClientMaterialization]);

  // Time-to-Interactive (TTI)
  useEffect(() => {
    if (!loadingAll && paginatedProducts.length > 0 && !ttiLoggedRef.current) {
      const tti = performance.now() - mountTimeRef.current;
      console.log(`[TTI] Page interactive after ${tti.toFixed(2)}ms (from component mount)`);
      ttiLoggedRef.current = true;
    }
  }, [loadingAll, paginatedProducts.length]);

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
    setItemsPerPage(10);
    setCurrentPage(1);
  };

  if (loadingAll && allProductsArray.length === 0) {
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

  if (errorAll) {
    return (
      <div className="p-6 text-center">
        <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded">
          ⚠️ {errorAll}
          <button
            onClick={() => fetchAllProducts()}
            className="ml-4 px-3 py-1 bg-red-100 rounded text-sm"
          >
            Retry
          </button>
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
        <div className="flex gap-2">
          <button
            onClick={() => logMetricsSummary()}
            className="text-xs bg-neutral-800 text-white px-3 py-1 rounded-full hover:bg-neutral-700"
          >
            📊 Log Metrics
          </button>
          <div className="text-xs text-neutral-500 bg-neutral-50 px-3 py-1 rounded-full border border-neutral-200">
            No cache baseline • Client-side filters
          </div>
        </div>
      </div>

      {/* Filter Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
        <div className="space-y-1">
          <label className="text-xs font-medium text-neutral-600 uppercase tracking-wider">
            Search
          </label>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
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
            onChange={(e) => setCategory(e.target.value)}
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
            onChange={(e) =>
              setSortBy(e.target.value as "title" | "price" | "rating" | "stock" | "")
            }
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
            onChange={(e) => setSortOrder(e.target.value as "asc" | "desc")}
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
            value={itemsPerPage}
            onChange={(e) => setItemsPerPage(Number(e.target.value))}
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

      {/* Products Table */}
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
            {paginatedProducts.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-neutral-400 text-sm">
                  No products match your filters.
                </td>
              </tr>
            ) : (
              paginatedProducts.map((product) => (
                <tr
                  key={product.id}
                  onClick={() => onSelectProduct(product.id)}
                  className="cursor-pointer transition hover:bg-neutral-50 group"
                >
                  <td className="px-4 py-3 text-sm text-neutral-500 font-mono">{product.id}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Image
                        src={getValidImageSrc(product.thumbnail)}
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
                    ${product.price?.toFixed(2) ?? '0.00'}
                  </td>
                  <td className="px-4 py-3 text-sm text-neutral-600">
                    {product.discountPercentage ?? 0}%
                  </td>
                  <td className="px-4 py-3 text-sm text-neutral-600">
                    ⭐ {product.rating?.toFixed(1) ?? '0.0'}
                  </td>
                  <td className="px-4 py-3 text-sm text-neutral-600">
                    {product.stock ?? 0} units
                  </td>
                  <td className="px-4 py-3 text-sm text-neutral-500">
                    {product.brand || "—"}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalProducts > 0 && (
        <div className="flex flex-col sm:flex-row justify-between items-center gap-3 pt-2 border-t border-neutral-100">
          <div className="text-sm text-neutral-500">
            Showing {startIndex + 1} - {Math.min(startIndex + itemsPerPage, totalProducts)} of {totalProducts} products
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setCurrentPage((p) => p - 1)}
              disabled={currentPage === 1}
              className={`px-3 py-1.5 text-sm font-medium rounded-md border transition ${currentPage > 1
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
              onClick={() => setCurrentPage((p) => p + 1)}
              disabled={currentPage === totalPages}
              className={`px-3 py-1.5 text-sm font-medium rounded-md border transition ${currentPage < totalPages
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
// Product Detail View (with simple update)
// ============================================================
interface ProductDetailViewProps {
  productId: number;
  onClose: () => void;
}

const ProductDetailView: React.FC<ProductDetailViewProps> = ({ productId, onClose }) => {
  const cachedProduct = useSimpleProductStore((s) => s.products[productId]);
  const isLoading = useSimpleProductStore((s) => s.loadingDetail[productId]);
  const isUpdating = useSimpleProductStore((s) => s.updating[productId]);
  const err = useSimpleProductStore((s) => s.errorDetail[productId] || s.updateError[productId]);
  const fetchProductById = useSimpleProductStore((s) => s.fetchProductById);
  const updateProduct = useSimpleProductStore((s) => s.updateProduct);
  const recordPropagationDelay = useSimpleProductStore((s) => s.recordPropagationDelay);

  const [editedTitle, setEditedTitle] = useState(cachedProduct?.title ?? "");
  const [updateSuccess, setUpdateSuccess] = useState(false);

  // Sync local title when product loads
  useEffect(() => {
    if (cachedProduct) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setEditedTitle(cachedProduct.title);
    }
  }, [cachedProduct]);

  // Fetch product if not already in store
  useEffect(() => {
    if (!cachedProduct && !isLoading) {
      fetchProductById(productId);
    }
  }, [productId, cachedProduct, isLoading, fetchProductById]);

  const handleUpdateTitle = async () => {
    if (!cachedProduct) return;
    if (!editedTitle.trim()) return;
    if (editedTitle === cachedProduct.title) return;

    setUpdateSuccess(false);
    const mutationStart = performance.now();
    try {
      await updateProduct(productId, { title: editedTitle });
      setUpdateSuccess(true);
      setTimeout(() => setUpdateSuccess(false), 2000);
      const propagationDelay = performance.now() - mutationStart;
      recordPropagationDelay(propagationDelay);
      console.log(`[Cross-View Propagation] Update reflected after ${propagationDelay.toFixed(2)}ms`);
    } catch {
      // Error is already in store
    }
  };

  if (isLoading && !cachedProduct) {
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

  if (!cachedProduct && !isLoading) {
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

  const product = cachedProduct!;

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
            src={getValidImageSrc(product.thumbnail)}
            alt={product.title}
            className="w-full h-64 object-cover grayscale"
            width={640}
            height={384}
          />
          {product.images && product.images.length > 0 && (
            <div className="flex gap-2 p-3 border-t border-neutral-200 overflow-x-auto">
              {product.images.slice(0, 4).map((img, idx) => (
                <Image
                  key={`${img}-${idx}`}
                  src={getValidImageSrc(img)}
                  alt={`${product.title} - image ${idx + 1}`}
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
          {err && (
            <div className="text-sm text-red-600 bg-red-50 p-2 rounded border border-red-200">
              ⚠️ {err}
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
    <span className="text-xs font-medium text-neutral-500 uppercase tracking-wide">{label}</span>
    <span className="text-sm text-neutral-800">{value}</span>
  </div>
);

export default ProductCatalogSimple;