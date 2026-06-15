import { NextRequest, NextResponse } from "next/server";
import { faker } from "@faker-js/faker";
import { PRODUCT_CATEGORIES, Product } from "@/types/product.types";
import ConnectDB from "@/config/db.config";
import { ProductModel } from "@/models/product.model";

// Helper function to generate a single fake product with a given ID
function generateFakeProduct(id: number): Product {
    const now = new Date().toISOString();
    const reviewCount = faker.number.int({ min: 0, max: 3 });

    return {
        id,
        title: faker.commerce.productName(),
        description: faker.commerce.productDescription(),
        category: faker.helpers.arrayElement(PRODUCT_CATEGORIES),
        price: parseFloat(faker.commerce.price({ min: 10, max: 1000 })),
        discountPercentage: faker.number.int({ min: 0, max: 30 }),
        rating: parseFloat(faker.number.float({ min: 1, max: 5, fractionDigits: 1 }).toString()),
        stock: faker.number.int({ min: 0, max: 500 }),
        tags: faker.helpers.arrayElements(
            ["trending", "new", "sale", "limited", "premium", "eco-friendly", "best-seller"],
            { min: 1, max: 3 }
        ),
        brand: faker.company.name(),
        sku: faker.string.alphanumeric(8).toUpperCase(),
        weight: faker.number.int({ min: 100, max: 5000 }),
        dimensions: {
            width: parseFloat(faker.number.float({ min: 5, max: 100, fractionDigits: 1 }).toString()),
            height: parseFloat(faker.number.float({ min: 5, max: 100, fractionDigits: 1 }).toString()),
            depth: parseFloat(faker.number.float({ min: 5, max: 100, fractionDigits: 1 }).toString()),
        },
        warrantyInformation: faker.helpers.arrayElement([
            "1 year warranty",
            "2 year warranty",
            "Lifetime warranty",
            "30-day warranty",
            "No warranty",
        ]),
        shippingInformation: faker.helpers.arrayElement([
            "Ships within 24 hours",
            "Ships in 2-3 business days",
            "Free shipping",
            "Express shipping available",
            "Ships from local warehouse",
        ]),
        availabilityStatus: faker.helpers.arrayElement([
            "In Stock",
            "Low Stock",
            "Out of Stock",
            "Pre-order",
            "Backorder",
        ]),
        reviews: Array.from({ length: reviewCount }, () => ({
            rating: faker.number.int({ min: 1, max: 5 }),
            comment: faker.lorem.sentence(),
            date: faker.date.past({ years: 1 }).toISOString(),
            reviewerName: faker.person.fullName(),
            reviewerEmail: faker.internet.email(),
        })),
        returnPolicy: faker.helpers.arrayElement([
            "30-day return policy",
            "14-day return policy",
            "No return policy",
            "Free returns within 7 days",
            "Exchange only",
        ]),
        minimumOrderQuantity: faker.number.int({ min: 1, max: 5 }),
        meta: {
            createdAt: now,
            updatedAt: now,
            barcode: faker.string.numeric(13),
            qrCode: faker.image.url(),
        },
        images: faker.helpers.arrayElements(
            [
                faker.image.url({ width: 400, height: 400 }),
                faker.image.url({ width: 400, height: 400 }),
                faker.image.url({ width: 400, height: 400 }),
                faker.image.url({ width: 400, height: 400 }),
            ],
            { min: 2, max: 4 }
        ),
        thumbnail: faker.image.url({ width: 200, height: 200 }),
    };
}

// POST: Create multiple fake products
export async function POST(request: NextRequest) {
    try {
        const body = await request.json();
        let { count } = body;

        // Validate count
        count = Number(count);
        if (isNaN(count) || count <= 0) {
            return NextResponse.json(
                { error: "Invalid count. Please provide a positive integer." },
                { status: 400 }
            );
        }

        // Limit to reasonable number to prevent overload
        const MAX_COUNT = 15000;
        if (count > MAX_COUNT) {
            return NextResponse.json(
                { error: `Count exceeds maximum allowed (${MAX_COUNT}).` },
                { status: 400 }
            );
        }

        await ConnectDB();

        // Find the highest existing ID to avoid conflicts
        const lastProduct = await ProductModel.findOne().sort({ id: -1 }).select("id").lean();
        const startId = (lastProduct?.id || 0) + 1;

        // Generate fake products
        const products: Product[] = [];
        for (let i = 0; i < count; i++) {
            products.push(generateFakeProduct(startId + i));
        }

        // Bulk insert products
        const result = await ProductModel.insertMany(products, { ordered: true });

        return NextResponse.json(
            {
                success: true,
                message: `Successfully created ${result.length} products.`,
                insertedCount: result.length,
                startId,
                endId: startId + result.length - 1,
            },
            { status: 201 }
        );
    } catch (error: unknown) {
        console.error("Error creating products:", error);
        return NextResponse.json(
            { error: "Failed to create products.", details: (error as Error).message },
            { status: 500 }
        );
    }
}

// DELETE: Delete multiple products (oldest by ID)
export async function DELETE(request: NextRequest) {
    try {
        const body = await request.json();
        let { count } = body;

        // Validate count
        count = Number(count);
        if (isNaN(count) || count <= 0) {
            return NextResponse.json(
                { error: "Invalid count. Please provide a positive integer." },
                { status: 400 }
            );
        }

        await ConnectDB();

        // First, get the IDs of the oldest products (smallest custom id field)
        const productsToDelete = await ProductModel.find()
            .sort({ id: 1 }) // Ascending: oldest first
            .limit(count)
            .select("id")
            .lean();

        if (productsToDelete.length === 0) {
            return NextResponse.json(
                { success: true, message: "No products to delete.", deletedCount: 0 },
                { status: 200 }
            );
        }

        const idsToDelete = productsToDelete.map((p) => p.id);

        // Delete products with those IDs
        const result = await ProductModel.deleteMany({ id: { $in: idsToDelete } });

        return NextResponse.json(
            {
                success: true,
                message: `Successfully deleted ${result.deletedCount} products.`,
                deletedCount: result.deletedCount,
                deletedIds: idsToDelete,
            },
            { status: 200 }
        );
    } catch (error: unknown) {
        console.error("Error deleting products:", error);
        return NextResponse.json(
            { error: "Failed to delete products.", details: (error as Error).message },
            { status: 500 }
        );
    }
}