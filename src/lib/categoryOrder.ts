import type { DBCategory } from '../types';

/** Elementni `from` indeksidan `to` indeksiga ko'chiradi (asl massivni o'zgartirmaydi). */
export function moveCategory<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) {
    return [...list];
  }
  const next = [...list];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/**
 * Saqlangan tartib (`id` yoki `name` ro'yxati) bo'yicha kategoriyalarni saralaydi.
 *
 * Ro'yxatda yo'q yangi kategoriyalar oxirida server tartibida qoladi; o'chirilgan
 * kategoriyalar e'tiborsiz qoldiriladi.
 */
export function applyCategoryOrder(
  categories: DBCategory[],
  savedOrder?: string[] | null,
): DBCategory[] {
  if (!Array.isArray(savedOrder) || savedOrder.length === 0) {
    return categories;
  }

  const remaining = new Map<string, DBCategory>();
  const byName = new Map<string, string>();
  for (const cat of categories) {
    const key = cat.id || cat.name;
    remaining.set(key, cat);
    byName.set(cat.name.trim().toLowerCase(), key);
  }

  const ordered: DBCategory[] = [];
  for (const token of savedOrder) {
    if (typeof token !== 'string' || !token.trim()) continue;
    const directKey = remaining.has(token)
      ? token
      : byName.get(token.trim().toLowerCase());
    if (!directKey) continue;
    const found = remaining.get(directKey);
    if (!found) continue;
    ordered.push(found);
    remaining.delete(directKey);
  }

  for (const rest of remaining.values()) {
    ordered.push(rest);
  }
  return ordered;
}
