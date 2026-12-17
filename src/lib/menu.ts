import { supabase } from './supabase';
import { compressImage } from './images';
import type { ItemOption, MenuCategory, MenuItem, MenuTab, StockItem } from './db.types';

export interface MenuData {
  tabs: MenuTab[];
  categories: MenuCategory[];
  items: MenuItem[];
  options: ItemOption[];
  stockItems: StockItem[];
}

/** Query key root for the whole menu of one business. */
export const menuKey = (businessId: string) => ['menu', businessId] as const;

export const MENU_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MENU_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Uploads one dish photo to the public bucket and returns its URL.
 * The file sits in a folder named after the business, which the storage
 * policy checks. The caller checks the type and the size first.
 */
export async function uploadMenuPhoto(businessId: string, file: File): Promise<string> {
  // A dish tile never shows wider than about 600 px on screen. 1280 px keeps it
  // sharp on a large screen and still cuts a phone photo down to well under
  // half a megabyte.
  const picture = await compressImage(file, {
    maxEdge: 1280,
    quality: 0.82,
    maxBytes: 400 * 1024,
  });
  const ext = picture.type === 'image/png' ? 'png' : picture.type === 'image/webp' ? 'webp' : 'jpg';
  const path = `${businessId}/${crypto.randomUUID()}.${ext}`;

  const { error } = await supabase.storage.from('menu-images').upload(path, picture, {
    cacheControl: '3600',
    contentType: picture.type,
    upsert: false,
  });
  if (error) throw new Error(error.message);

  const { data } = supabase.storage.from('menu-images').getPublicUrl(path);
  return data.publicUrl;
}

export async function fetchMenu(businessId: string): Promise<MenuData> {
  const [tabs, categories, items, options, stockItems] = await Promise.all([
    supabase
      .from('menu_tabs')
      .select('*')
      .eq('business_id', businessId)
      .order('sort_order')
      .order('name')
      .returns<MenuTab[]>(),
    supabase
      .from('menu_categories')
      .select('*')
      .eq('business_id', businessId)
      .order('sort_order')
      .order('name')
      .returns<MenuCategory[]>(),
    supabase
      .from('menu_items')
      .select('*')
      .eq('business_id', businessId)
      .order('sort_order')
      .order('name')
      .returns<MenuItem[]>(),
    supabase
      .from('item_options')
      .select('*')
      .eq('business_id', businessId)
      .order('sort_order')
      .order('name')
      .returns<ItemOption[]>(),
    supabase
      .from('stock_items')
      .select('*')
      .eq('business_id', businessId)
      .order('name')
      .returns<StockItem[]>(),
  ]);

  for (const result of [tabs, categories, items, options, stockItems]) {
    if (result.error) throw new Error(result.error.message);
  }

  return {
    tabs: tabs.data ?? [],
    categories: categories.data ?? [],
    items: items.data ?? [],
    options: options.data ?? [],
    stockItems: stockItems.data ?? [],
  };
}
