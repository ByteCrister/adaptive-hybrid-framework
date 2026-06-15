// app/api/products/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { ProductModel } from '@/models/product.model';
import { ProductsResponse } from '@/types/product.types';
import ConnectDB from '@/config/db.config';

interface Filter {
    [key: string]: unknown;
    $or?: Array<Record<string, unknown>>;
    price?: { $gte?: number; $lte?: number };
    rating?: { $gte?: number };
    stock?: { $gt?: number } | number;
}

export async function GET(request: NextRequest): Promise<NextResponse<ProductsResponse | { error: string }>> {
    await ConnectDB();

    const searchParams = request.nextUrl.searchParams;

    // Parse parameters
    const limit = Math.min(parseInt(searchParams.get('limit') || '10', 10), 100);
    const skip = parseInt(searchParams.get('skip') || '0', 10);
    const category = searchParams.get('category');
    const search = searchParams.get('search');
    const sortBy = searchParams.get('sortBy') as 'title' | 'price' | 'rating' | 'stock' | null;
    const order = (searchParams.get('order') || 'asc') as 'asc' | 'desc';
    const minPrice = searchParams.get('minPrice');
    const maxPrice = searchParams.get('maxPrice');
    const minRating = searchParams.get('minRating');
    const inStock = searchParams.get('inStock');
    // Select – ensure we exclude `_id` and `__v`, and always include `id`
    let select = searchParams.get('select') || 'id title description category price discountPercentage rating stock brand thumbnail images';

    // Normalise: replace commas with spaces, collapse multiple spaces
    select = select.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();

    // Ensure 'id' is present
    if (!select.includes('id')) select = 'id ' + select;

    // Remove any accidental _id or __v
    select = select.replace(/_id|__v/g, '').trim();

    // Build MongoDB filter
    const filter: Filter = {};

    // Category filter
    if (category && category !== 'none') {
        filter.category = category;
    }

    // Search filter (multi-field, case‑insensitive)
    if (search && search.trim()) {
        const searchTerm = search.trim();
        const searchRegex = { $regex: searchTerm, $options: 'i' };

        // Explicitly type the array to avoid TypeScript inference issues
        const orConditions: Record<string, unknown>[] = [
            { title: searchRegex },
            { description: searchRegex },
            { brand: searchRegex },
            { category: searchRegex },
        ];

        // Only add tags search if the field exists and is an array
        if (ProductModel.schema.path('tags')?.instance === 'Array') {
            orConditions.push({
                tags: { $elemMatch: { $regex: searchTerm, $options: 'i' } }
            });
        }

        filter.$or = orConditions;
    }

    // Price range
    if (minPrice !== null || maxPrice !== null) {
        filter.price = {};
        if (minPrice !== null) filter.price.$gte = parseFloat(minPrice);
        if (maxPrice !== null) filter.price.$lte = parseFloat(maxPrice);
    }

    // Minimum rating
    if (minRating !== null) {
        filter.rating = { $gte: parseFloat(minRating) };
    }

    // Stock filter
    if (inStock === 'true') {
        filter.stock = { $gt: 0 };
    } else if (inStock === 'false') {
        filter.stock = 0;
    }

    // Sorting
    const sort: Record<string, 1 | -1> = {};
    if (sortBy) {
        sort[sortBy] = order === 'asc' ? 1 : -1;
        // Optional: case‑insensitive sorting for title
        if (sortBy === 'title') {
            // We'll apply collation in the query (see below)
        }
    } else {
        sort.id = 1;
    }

    try {
        // Build the base query
        let query = ProductModel.find(filter).select(select).skip(skip).limit(limit);
        if (sortBy) {
            query = query.sort(sort);
            if (sortBy === 'title') {
                query = query.collation({ locale: 'en', strength: 2 }); // case‑insensitive sorting
            }
        } else {
            query = query.sort(sort);
        }

        // Execute in parallel
        const [products, total] = await Promise.all([
            query.lean(),
            ProductModel.countDocuments(filter),
        ]);

        // The lean() result may still contain _id if MongoDB added it, so we strip it explicitly
        const cleanProducts = products.map((product) => {
            const { _id, __v, ...rest } = product;
            return rest;
        }) as ProductsResponse['products'];

        return NextResponse.json({
            products: cleanProducts,
            total,
            skip,
            limit,
        });
    } catch (error) {
        console.error('Error fetching products:', error);
        return NextResponse.json(
            { error: 'Failed to fetch products' },
            { status: 500 }
        );
    }
}