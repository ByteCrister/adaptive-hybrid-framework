import { NextRequest, NextResponse } from 'next/server';
import { ProductModel } from '@/models/product.model';
import ConnectDB from '@/config/db.config';

type RouteParams = {
    params: Promise<{ id: string }>;
};

export async function GET(
    request: NextRequest,
    { params }: RouteParams
) {
    await ConnectDB();

    const { id: productId } = await params;
    const id = parseInt(productId);

    if (isNaN(id)) {
        return NextResponse.json(
            { error: 'Invalid product id' },
            { status: 400 }
        );
    }

    const product = await ProductModel.findOne({ id }).lean();

    if (!product) {
        return NextResponse.json(
            { error: 'Product not found' },
            { status: 404 }
        );
    }

    return NextResponse.json(product);
}

export async function PUT(
    request: NextRequest,
    { params }: RouteParams
) {
    await ConnectDB();

    const { id: productId } = await params;
    const id = parseInt(productId);

    if (isNaN(id)) {
        return NextResponse.json(
            { error: 'Invalid product id' },
            { status: 400 }
        );
    }

    const updates = await request.json();

    // Prevent overwriting critical fields
    delete updates.id;
    delete updates._id;

    const updatedProduct = await ProductModel.findOneAndUpdate(
        { id },
        { $set: updates },
        {
            new: true,
            runValidators: true,
        }
    ).lean();

    if (!updatedProduct) {
        return NextResponse.json(
            { error: 'Product not found' },
            { status: 404 }
        );
    }

    return NextResponse.json(updatedProduct);
}