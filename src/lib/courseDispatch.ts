import type { CartItem, DBCategory, DBProduct } from '../types';

export type CourseNumber = 1 | 2 | 3;

const normalizeKey = (value?: string | null): string =>
  String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();

/** Qatorning yuborish navbati (standart: 1). */
export function itemCourse(item?: { course?: number | null } | null): CourseNumber {
  if (item?.course === 2) return 2;
  if (item?.course === 3) return 3;
  return 1;
}

/** Navbatni 1 -> 2 -> 3 -> 1 aylantiradi. */
export function nextCourse(current: CourseNumber): CourseNumber {
  if (current === 1) return 2;
  if (current === 2) return 3;
  return 1;
}

/**
 * Oshxona bo'limi nomidan standart navbatni aniqlaydi:
 * - "2-taom", "2-блюдо", "2nd..." -> 2 (kutishda qoladi)
 * - "3-taom", "3-блюдо", "3rd..." -> 3 (kutishda qoladi)
 * - "1-taom", "Bar", "Salat", bo'sh -> 1 (darhol yuboriladi)
 */
export function defaultCourseForSection(kitchenSection?: string | null): CourseNumber {
  const s = normalizeKey(kitchenSection);
  if (!s) return 1;
  if (/^2(\b|[-.\s]|nd)/.test(s)) return 2;
  if (/^3(\b|[-.\s]|rd)/.test(s)) return 3;
  return 1;
}

/** Taom savatga qo'shilganda uning kategoriyasiga qarab standart navbatni beradi. */
export function defaultCourseForProduct(
  product: Pick<DBProduct, 'category'>,
  categories: DBCategory[],
): CourseNumber {
  const catKey = normalizeKey(product.category);
  if (!catKey) return 1;
  const cat = categories.find((c) => normalizeKey(c.name) === catKey);
  return defaultCourseForSection(cat?.kitchenSection);
}

/** Savatdagi qatorlarni navbat (1, 2, 3) bo'yicha tartiblangan guruhlarga bo'ladi. */
export function groupCartByCourse(
  cart: CartItem[],
): { course: CourseNumber; items: CartItem[] }[] {
  const buckets: Record<CourseNumber, CartItem[]> = { 1: [], 2: [], 3: [] };
  for (const item of cart) {
    buckets[itemCourse(item)].push(item);
  }
  return ([1, 2, 3] as CourseNumber[])
    .filter((c) => buckets[c].length > 0)
    .map((c) => ({ course: c, items: buckets[c] }));
}

export interface DispatchPartition {
  /** Yuborilayotgan navbat raqami (1, 2 yoki 3). */
  course: CourseNumber;
  /** Hozir oshxonaga yuboriladigan qatorlar. */
  toSend: CartItem[];
  /** Savatda kutishda qoladigan qatorlar (keyingi navbatlar). */
  remaining: CartItem[];
}

/**
 * "Buyurtmani tasdiqlash" bosilganda qaysi taomlar HOZIR ketishi va qaysilari
 * KUTISHDA qolishini hal qiladi.
 *
 * - `sendAll: true` (masalan to'lovdan oldin stol yopilayotganda): hammasi ketadi.
 * - `targetCourse` berilsa: aynan o'sha navbat ketadi.
 * - Aks holda: savatdagi ENG KICHIK navbat (avval 1-navbat, keyingi bosishda
 *   2-navbat, keyin 3-navbat) ketadi, qolganlari savatda kutib turadi.
 */
export function partitionCartForDispatch(
  cart: CartItem[],
  opts?: { targetCourse?: CourseNumber; sendAll?: boolean },
): DispatchPartition {
  if (cart.length === 0) {
    return { course: 1, toSend: [], remaining: [] };
  }
  if (opts?.sendAll) {
    return { course: 1, toSend: cart, remaining: [] };
  }

  const course: CourseNumber =
    opts?.targetCourse ??
    cart.reduce<CourseNumber>((min, item) => {
      const c = itemCourse(item);
      return c < min ? c : min;
    }, 3);

  const toSend: CartItem[] = [];
  const remaining: CartItem[] = [];
  for (const item of cart) {
    if (itemCourse(item) === course) {
      toSend.push(item);
    } else {
      remaining.push(item);
    }
  }
  return { course, toSend, remaining };
}
