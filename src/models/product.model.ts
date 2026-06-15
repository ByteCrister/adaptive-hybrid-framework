// product.model.ts
import mongoose, { Schema, Model } from 'mongoose';
import { Product } from '@/types/product.types';

// Document type (no _id, no timestamps)
export type ProductDocument = Omit<Product, 'id'> & Document & { id: number };

const ProductSchema = new Schema<ProductDocument>(
    {
        id: {
            type: Number,
            required: true,
        },
        title: {
            type: String,
            required: true,
        },
        description: {
            type: String,
            required: true,
        },
        category: {
            type: String,
            required: true,
        },
        price: {
            type: Number,
            required: true,
        },
        discountPercentage: {
            type: Number,
            default: 0,
        },
        rating: {
            type: Number,
            default: 0,
        },
        stock: {
            type: Number,
            default: 0,
        },
        tags: {
            type: [String],
            default: [],
        },
        brand: {
            type: String,
            default: null,
        },
        sku: {
            type: String,
            default: null,
        },
        weight: {
            type: Number,
            default: null,
        },
        dimensions: {
            width: { type: Number, default: null },
            height: { type: Number, default: null },
            depth: { type: Number, default: null },
            _id: false, // Prevents Mongoose from adding an _id field
        },
        warrantyInformation: {
            type: String,
            default: null,
        },
        shippingInformation: {
            type: String,
            default: null,
        },
        availabilityStatus: {
            type: String,
            default: null,
        },
        reviews: [
            {
                rating: { type: Number, required: true },
                comment: { type: String, required: true },
                date: { type: String, required: true },
                reviewerName: { type: String, required: true },
                reviewerEmail: { type: String, required: true },
                _id: false, // No _id for each review
            },
        ],
        returnPolicy: {
            type: String,
            default: null,
        },
        minimumOrderQuantity: {
            type: Number,
            default: 1,
        },
        meta: {
            createdAt: { type: String, default: null },
            updatedAt: { type: String, default: null },
            barcode: { type: String, default: null },
            qrCode: { type: String, default: null },
            _id: false,
        },
        images: {
            type: [String],
            required: true,
        },
        thumbnail: {
            type: String,
            required: true,
        },
    },
    {
        // Completely disable Mongoose's automatic _id field
        _id: false,
        // Disable automatic createdAt/updatedAt (we use meta.createdAt/meta.updatedAt)
        timestamps: false,
        // Ensure the output JSON matches exactly our defined fields
        toJSON: {
            transform: (_, ret) => {
                // No _id or __v to delete because they don't exist
                return ret;
            },
        },
    }
);

// Indexes for performance (matching common query patterns)
ProductSchema.index({ id: 1 }, { unique: true }); // Primary lookup
// Category + sorting
ProductSchema.index({ category: 1, price: 1 });
ProductSchema.index({ category: 1, rating: 1 });
ProductSchema.index({ category: 1, title: 1 }); // if sorting by title

// Search (text) + price/rating – text index is already there, but combine with sorting
ProductSchema.index({ title: 'text', price: 1 });
ProductSchema.index({ title: 'text', rating: 1 });

// For in‑stock filtering – add stock to category/price indexes
ProductSchema.index({ category: 1, stock: 1, price: 1 });

export const ProductModel: Model<ProductDocument> =
    mongoose.models.Product || mongoose.model<ProductDocument>('Product', ProductSchema);