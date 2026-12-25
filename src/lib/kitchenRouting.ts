import type { DBCategory, DBProduct } from '../types';

export interface KitchenSlipGroup {
  /** Bo'lim nomi (masalan: "1-taom", "2-taom", "Bar"). Bo'sh — umumiy chek. */
  section: string;
  items: any[];
}

const normalizeKey = (value?: string | null): string =>
  String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Kafe kategoriyalaridan barcha oshxona bo'limlari ro'yxatini oladi.
 * Tartib menyu kategoriyalari tartibiga mos; takroriylar olib tashlanadi.
 */
export function extractKitchenSections(categories: DBCategory[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const cat of categories) {
    const raw = (cat.kitchenSection || '').trim();
    if (!raw) continue;
    const key = normalizeKey(raw);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(raw);
  }
  return out;
}

function parseRawItems(items: unknown): any[] {
  if (Array.isArray(items)) return items;
  if (typeof items === 'string') {
    try {
      const parsed = JSON.parse(items);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Oshxona chekidagi taomlarni kategoriyaning `kitchenSection` maydoni
 * bo'yicha alohida guruhlarga ajratadi.
 *
 * Qoidalar:
 * - Agar kafeda birorta ham taomning bo'limi belgilanmagan bo'lsa,
 *   `[{ section: '', items }]` qaytadi — ya'ni eski bitta chek o'zgarmaydi.
 * - Bo'limlar tartibi kategoriyalar ro'yxati tartibida saqlanadi.
 * - Bo'limi belgilanmagan taomlar (aralash buyurtmada) oxirgi `section: ''`
 *   guruhida alohida qaytadi, shunda hech bir taom yo'qolmaydi.
 */
export function splitItemsByKitchenSection(
  rawItems: unknown,
  products: DBProduct[],
  categories: DBCategory[],
): KitchenSlipGroup[] {
  const items = parseRawItems(rawItems);
  if (items.length === 0) return [{ section: '', items: [] }];

  // Kategoriya nomi -> oshxona bo'limi (asl registrda)
  const categorySectionByKey = new Map<string, string>();
  const sectionOrder: string[] = [];
  const sectionOrderSeen = new Set<string>();

  for (const cat of categories) {
    const sec = (cat.kitchenSection || '').trim();
    if (!sec) continue;
    categorySectionByKey.set(normalizeKey(cat.name), sec);
    const secKey = normalizeKey(sec);
    if (!sectionOrderSeen.has(secKey)) {
      sectionOrderSeen.add(secKey);
      sectionOrder.push(secKey);
    }
  }

  // Agar birorta kategoriyada bo'lim bo'lmasa — tez yo'l (eski xatti-harakat).
  if (categorySectionByKey.size === 0) {
    return [{ section: '', items }];
  }

  const productById = new Map<string, DBProduct>();
  const productByName = new Map<string, DBProduct>();
  for (const p of products) {
    productById.set(p.id, p);
    productByName.set(normalizeKey(p.name), p);
  }

  const resolveSection = (item: any): string => {
    // 1. Qatorning o'zida kategoriya bo'lsa
    const directCat = typeof item?.category === 'string' ? item.category : '';
    if (directCat) {
      const sec = categorySectionByKey.get(normalizeKey(directCat));
      if (sec) return sec;
    }

    // 2. productId / id orqali mahsulotdan topish (eng ishonchli yo'l)
    const pid = item?.productId || item?.id;
    if (typeof pid === 'string' && pid) {
      const prod = productById.get(pid);
      if (prod?.category) {
        const sec = categorySectionByKey.get(normalizeKey(prod.category));
        if (sec) return sec;
      }
    }

    // 3. Nom bo'yicha zaxira qidiruv (masalan "Osh (Katta)" -> "Osh")
    const rawName = String(item?.name || item?.product?.name || '').trim();
    if (rawName) {
      const exact = productByName.get(normalizeKey(rawName));
      if (exact?.category) {
        const sec = categorySectionByKey.get(normalizeKey(exact.category));
        if (sec) return sec;
      }
      const baseName = rawName.replace(/\s*\([^)]*\)\s*$/, '').trim();
      if (baseName && baseName !== rawName) {
        const baseProd = productByName.get(normalizeKey(baseName));
        if (baseProd?.category) {
          const sec = categorySectionByKey.get(normalizeKey(baseProd.category));
          if (sec) return sec;
        }
      }
    }

    return '';
  };

  const buckets = new Map<string, KitchenSlipGroup>();
  let anySectionAssigned = false;

  for (const item of items) {
    const section = resolveSection(item);
    if (section) anySectionAssigned = true;
    const key = normalizeKey(section);
    const existing = buckets.get(key);
    if (existing) {
      existing.items.push(item);
    } else {
      buckets.set(key, { section, items: [item] });
    }
  }

  if (!anySectionAssigned) {
    return [{ section: '', items }];
  }

  // Kategoriyalar tartibi bo'yicha chiqaramiz; bo'limsizlar eng oxirida.
  const ordered: KitchenSlipGroup[] = [];
  for (const secKey of sectionOrder) {
    const group = buckets.get(secKey);
    if (group) {
      ordered.push(group);
      buckets.delete(secKey);
    }
  }
  const unassigned = buckets.get('');
  buckets.delete('');
  for (const rest of buckets.values()) ordered.push(rest);
  if (unassigned) ordered.push(unassigned);

  return ordered;
}

/**
 * Bo'lim uchun printer nomini aniqlaydi.
 * Alohida printer tanlanmagan bo'lsa asosiy tizim printeriga tushadi.
 */
export function resolvePrinterForSection(
  section: string,
  sectionPrinters?: Record<string, string>,
  defaultPrinterName?: string,
): string | undefined {
  const cleanSection = section.trim();
  if (cleanSection && sectionPrinters) {
    const direct = sectionPrinters[cleanSection]?.trim();
    if (direct) return direct;
    // Registr farq qilsa ham topib olsin ("Bar" vs "bar")
    const targetKey = normalizeKey(cleanSection);
    for (const [k, v] of Object.entries(sectionPrinters)) {
      if (normalizeKey(k) === targetKey && v?.trim()) {
        return v.trim();
      }
    }
  }
  const fallback = defaultPrinterName?.trim();
  return fallback || undefined;
}
