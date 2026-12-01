import type { InventoryBody, PurchaseBody, PurchaseRequestBody, ShopBody } from '../types/domain';
import { request } from './client';

export const getShop = (): Promise<ShopBody> => request<ShopBody>('/api/shop');

export const getInventory = (): Promise<InventoryBody> => request<InventoryBody>('/api/inventory');

export const purchase = (body: PurchaseRequestBody): Promise<PurchaseBody> =>
  request<PurchaseBody>('/api/purchases', { method: 'POST', body });
