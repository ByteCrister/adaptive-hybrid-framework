'use client';   // Required because Tabs use client-side state

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import ProductCatalogHybrid from './ProductCatalogHybrid';
import ProductCatalogSimple from './ProductCatalogSimple';

export default function Home() {
    return (
        <main className="w-full p-4">
            <Tabs defaultValue="hybrid-caching" className="w-full">   {/* ← removed max-w-2xl */}
                <TabsList className="grid w-full grid-cols-2">
                    <TabsTrigger value="no-caching">No caching</TabsTrigger>
                    <TabsTrigger value="hybrid-caching">With Hybrid cacheing</TabsTrigger>
                </TabsList>

                <TabsContent value="no-caching">
                    <ProductCatalogSimple />
                </TabsContent>

                <TabsContent value="hybrid-caching">
                    <ProductCatalogHybrid />
                </TabsContent>
            </Tabs>
        </main>
    );
}