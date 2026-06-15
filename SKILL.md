# Black & White UI Skill – Consistent Grayscale Design for AI‑Generated Components

This skill defines a strict **grayscale design system** (black, white, and shades of gray) that works with Tailwind CSS and shadcn/ui. It ensures every AI‑generated component follows the same visual language – perfect for caching demos, product listings, or any monochrome interface.

---

## 1. Color Palette (Tailwind CSS)

| Role                | Tailwind Class         | Hex       | Usage                           |
| ------------------- | ---------------------- | --------- | ------------------------------- |
| Primary background  | `bg-white` / `bg-black`| `#FFFFFF` / `#000000` | Main page / inverted sections |
| Surface (cards)     | `bg-neutral-50`        | `#FAFAFA` | Cards, modals, sidebars        |
| Elevated surface    | `bg-white`             | `#FFFFFF` | Active tabs, dropdowns         |
| Border              | `border-neutral-200`   | `#E5E5E5` | Dividers, outlines             |
| Subtle border       | `border-neutral-100`   | `#F5F5F5` | Table cells, inactive elements |
| Text primary        | `text-neutral-900`     | `#171717` | Headings, main copy            |
| Text secondary      | `text-neutral-600`     | `#525252` | Labels, hints                  |
| Text disabled       | `text-neutral-400`     | `#A3A3A3` | Placeholders, inactive tabs    |
| Icon / accent       | `text-neutral-700`     | `#404040` | Icons, interactive elements    |
| Hover background    | `hover:bg-neutral-100` | `#F5F5F5` | Buttons, list items            |
| Active background   | `bg-neutral-200`       | `#E5E5E5` | Selected tab, pressed state    |
| Shadow              | `shadow-neutral-200/50`| `#E5E5E5` with 50% opacity | Soft grayscale shadow |

**Rule:** Never use any color except shades of gray (no blue, red, green, etc.). Use `neutral` or `slate` family consistently.

---

## 2. Typography

```css
/* Apply globally */
font-family: 'Inter', system-ui, -apple-system, sans-serif;
```

| Element        | Tailwind Classes                     | Size / Weight |
| -------------- | ------------------------------------ | ------------- |
| Page title     | `text-3xl font-bold tracking-tight`  | 30px / 700    |
| Section header | `text-xl font-semibold`              | 20px / 600    |
| Card title     | `text-lg font-medium`                | 18px / 500    |
| Body text      | `text-base font-normal`              | 16px / 400    |
| Small text     | `text-sm font-normal`                | 14px / 400    |
| Helper / meta  | `text-xs font-light`                 | 12px / 300    |

**Line heights:**  
- Headings: `leading-tight` (1.25)  
- Body: `leading-relaxed` (1.625)

---

## 3. Spacing & Layout

Use Tailwind’s spacing scale consistently:

```js
// Example spacing tokens (no custom values)
padding: p-2, p-4, p-6;
margin: m-2, m-4, m-6;
gap: gap-2, gap-4, gap-6;
```

**Typical component gaps:**  
- Between sections: `space-y-8`  
- Between cards: `gap-6`  
- Inside card: `p-6`, inner spacing `space-y-4`

**Container width:**  
`max-w-7xl mx-auto px-4 sm:px-6 lg:px-8`

---

## 4. Component Style Guide (shadcn/ui overrides)

Override the default shadcn/ui styles with these black‑and‑white variants.

### Tabs (`Tabs`)

```tsx
<TabsList className="border-b border-neutral-200 bg-transparent">
  <TabsTrigger
    value="no-caching"
    className="data-[state=active]:bg-white data-[state=active]:text-neutral-900 
               data-[state=active]:shadow-none text-neutral-600 
               border-b-2 border-transparent data-[state=active]:border-neutral-900
               rounded-none px-4 py-2"
  >
    No caching
  </TabsTrigger>
  {/* same for second tab */}
</TabsList>
```

### Cards (Product card)

```tsx
<div className="bg-neutral-50 border border-neutral-200 rounded-lg overflow-hidden hover:shadow-md transition-shadow">
  <img src={thumbnail} alt="" className="w-full h-48 object-cover grayscale" />
  <div className="p-4 space-y-2">
    <h3 className="font-medium text-neutral-900 line-clamp-1">{title}</h3>
    <p className="text-sm text-neutral-600">${price}</p>
  </div>
</div>
```

### Buttons

| Variant | Classes |
| ------- | ------- |
| Primary | `bg-neutral-900 text-white hover:bg-neutral-800 focus:ring-neutral-500` |
| Secondary | `bg-white border border-neutral-300 text-neutral-700 hover:bg-neutral-50` |
| Ghost | `text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900` |

### Table (for product list)

```tsx
<table className="min-w-full divide-y divide-neutral-200">
  <thead className="bg-neutral-50">
    <tr>
      <th className="px-6 py-3 text-left text-xs font-medium text-neutral-500 uppercase tracking-wider">
        Product
      </th>
      {/* ... */}
    </tr>
  </thead>
  <tbody className="bg-white divide-y divide-neutral-200">
    {/* rows */}
  </tbody>
</table>
```

---

## 5. Differentiating “No Caching” vs “Hybrid Caching” (same theme)

| Aspect              | No Caching Tab                       | Hybrid Caching Tab                   |
| ------------------- | ------------------------------------ | ------------------------------------ |
| Border style        | Solid `border-neutral-300`           | Dashed `border-neutral-400` ( `border-dashed` ) |
| Background pattern  | None                                 | Subtle diagonal stripes (via `bg-[repeating-linear-gradient(...)]`) |
| Icon                | `X` circle (Lucide `XCircle`)        | `Zap` or `Database` (Lucide `Zap`)   |
| Loading indicator   | Default spinner (`text-neutral-400`) | Same spinner – no color difference   |
| Tooltip / badge     | “Always fresh” – `text-neutral-500`  | “Smart cached” – `text-neutral-900` bold 