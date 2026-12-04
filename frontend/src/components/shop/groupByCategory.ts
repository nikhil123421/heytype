import type { ShopItemBody } from '../../types/domain';

export interface ShopGroup {
  /** Power_Category from the server; '' when the server sent none. */
  category: string;
  items: ShopItemBody[];
}

/** Groups items by the server's Power_Category, keeping the server order of both groups and items. */
export function groupByCategory(items: readonly ShopItemBody[]): ShopGroup[] {
  const groups: ShopGroup[] = [];
  for (const item of items) {
    const category = item.category ?? '';
    let g = groups.find((x) => x.category === category);
    if (!g) {
      g = { category, items: [] };
      groups.push(g);
    }
    g.items.push(item);
  }
  return groups;
}
