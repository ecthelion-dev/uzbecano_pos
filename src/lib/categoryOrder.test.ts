import { describe, it, expect } from 'vitest';
import { applyCategoryOrder, moveCategory } from './categoryOrder';
import type { DBCategory } from '../types';

const cats: DBCategory[] = [
  { id: 'c1', name: 'Ichimlik' },
  { id: 'c2', name: "Sho'rva" },
  { id: 'c3', name: 'Salat' },
  { id: 'c4', name: 'Asosiy' },
];

describe('moveCategory', () => {
  it('elementni yangi o‘ringa ko‘chiradi va asl massivga tegmaydi', () => {
    const moved = moveCategory(cats, 3, 0);
    expect(moved.map((c) => c.id)).toEqual(['c4', 'c1', 'c2', 'c3']);
    expect(cats.map((c) => c.id)).toEqual(['c1', 'c2', 'c3', 'c4']);
  });

  it('chegaradan tashqari indeksda ro‘yxat o‘zgarmaydi', () => {
    expect(moveCategory(cats, 0, -1).map((c) => c.id)).toEqual(['c1', 'c2', 'c3', 'c4']);
    expect(moveCategory(cats, 3, 4).map((c) => c.id)).toEqual(['c1', 'c2', 'c3', 'c4']);
  });
});

describe('applyCategoryOrder', () => {
  it('saqlangan id tartibini qo‘llaydi va yangi kategoriyalarni oxirida qoldiradi', () => {
    const result = applyCategoryOrder(cats, ['c4', 'c2', 'o_chirilgan']);
    expect(result.map((c) => c.id)).toEqual(['c4', 'c2', 'c1', 'c3']);
  });

  it('saqlangan tartib bo‘sh bo‘lsa server tartibini saqlaydi', () => {
    expect(applyCategoryOrder(cats, []).map((c) => c.id)).toEqual(['c1', 'c2', 'c3', 'c4']);
    expect(applyCategoryOrder(cats, null).map((c) => c.id)).toEqual(['c1', 'c2', 'c3', 'c4']);
  });
});
