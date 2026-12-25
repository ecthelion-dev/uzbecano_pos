import { describe, it, expect } from 'vitest';
import {
  defaultCourseForProduct,
  defaultCourseForSection,
  groupCartByCourse,
  nextCourse,
  partitionCartForDispatch,
} from './courseDispatch';
import type { CartItem, DBCategory } from '../types';

const categories: DBCategory[] = [
  { id: 'c1', name: 'Ichimlik', kitchenSection: 'Bar' },
  { id: 'c2', name: "Sho'rva", kitchenSection: '1-taom' },
  { id: 'c3', name: 'Asosiy', kitchenSection: '2-taom' },
  { id: 'c4', name: 'Dessert', kitchenSection: '3-taom' },
  { id: 'c5', name: 'Non', kitchenSection: null },
];

const line = (id: string, name: string, course?: 1 | 2 | 3): CartItem => ({
  lineId: id,
  product: { id, name, category: 'Test', price: 10000 },
  quantity: 1,
  course,
});

describe('defaultCourseForSection / defaultCourseForProduct', () => {
  it('2-taom va 3-taom kategoriyalari avtomatik kutish navbatiga tushadi', () => {
    expect(defaultCourseForSection('Bar')).toBe(1);
    expect(defaultCourseForSection('1-taom')).toBe(1);
    expect(defaultCourseForSection('2-taom')).toBe(2);
    expect(defaultCourseForSection('2-блюдо')).toBe(2);
    expect(defaultCourseForSection('3-taom')).toBe(3);
    expect(defaultCourseForSection(null)).toBe(1);

    expect(defaultCourseForProduct({ category: "Sho'rva" }, categories)).toBe(1);
    expect(defaultCourseForProduct({ category: 'Asosiy' }, categories)).toBe(2);
    expect(defaultCourseForProduct({ category: 'Dessert' }, categories)).toBe(3);
    expect(defaultCourseForProduct({ category: 'Non' }, categories)).toBe(1);
  });

  it('nextCourse 1 -> 2 -> 3 -> 1 aylantiradi', () => {
    expect(nextCourse(1)).toBe(2);
    expect(nextCourse(2)).toBe(3);
    expect(nextCourse(3)).toBe(1);
  });
});

describe('partitionCartForDispatch', () => {
  it('1-navbat va 2-navbat aralash bo‘lsa avval faqat 1-navbat ketadi, 2-navbat kutishda qoladi', () => {
    const cart = [
      line('l1', 'Choy', 1),
      line('l2', 'Sho‘rva', 1),
      line('l3', 'Pasta', 2),
      line('l4', 'Tort', 3),
    ];

    const first = partitionCartForDispatch(cart);
    expect(first.course).toBe(1);
    expect(first.toSend.map((i) => i.lineId)).toEqual(['l1', 'l2']);
    expect(first.remaining.map((i) => i.lineId)).toEqual(['l3', 'l4']);

    // Keyingi bosishda faqat 2-navbat ketadi, 3-navbat kutishda qoladi
    const second = partitionCartForDispatch(first.remaining);
    expect(second.course).toBe(2);
    expect(second.toSend.map((i) => i.lineId)).toEqual(['l3']);
    expect(second.remaining.map((i) => i.lineId)).toEqual(['l4']);

    // Oxirgi bosishda 3-navbat ketadi va savat bo‘shaydi
    const third = partitionCartForDispatch(second.remaining);
    expect(third.course).toBe(3);
    expect(third.toSend.map((i) => i.lineId)).toEqual(['l4']);
    expect(third.remaining).toEqual([]);
  });

  it('sendAll: true (to‘lovdan oldin yopish) hamma navbatni birga yuboradi', () => {
    const cart = [line('l1', 'Sho‘rva', 1), line('l2', 'Pasta', 2)];
    const all = partitionCartForDispatch(cart, { sendAll: true });
    expect(all.toSend).toHaveLength(2);
    expect(all.remaining).toEqual([]);
  });

  it('bo‘limi yo‘q oddiy kafeda (course yo‘q) hamma taom 1-navbatda ketadi', () => {
    const cart = [line('l1', 'Cappuccino'), line('l2', 'Latte')];
    const res = partitionCartForDispatch(cart);
    expect(res.course).toBe(1);
    expect(res.toSend).toHaveLength(2);
    expect(res.remaining).toEqual([]);
  });
});

describe('groupCartByCourse', () => {
  it('savatni 1, 2, 3 tartibida guruhlaydi', () => {
    const cart = [line('l2', 'Pasta', 2), line('l1', 'Sho‘rva', 1), line('l3', 'Choy', 1)];
    const groups = groupCartByCourse(cart);
    expect(groups.map((g) => g.course)).toEqual([1, 2]);
    expect(groups[0].items.map((i) => i.lineId)).toEqual(['l1', 'l3']);
    expect(groups[1].items.map((i) => i.lineId)).toEqual(['l2']);
  });
});
