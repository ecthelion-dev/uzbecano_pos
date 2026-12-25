import { describe, it, expect } from 'vitest';
import {
  extractKitchenSections,
  splitItemsByKitchenSection,
  resolvePrinterForSection,
} from './kitchenRouting';
import type { DBCategory, DBProduct } from '../types';

const categories: DBCategory[] = [
  { id: 'c1', name: 'Ichimliklar', kitchenSection: 'Bar' },
  { id: 'c2', name: 'Choylar', kitchenSection: 'Bar' },
  { id: 'c3', name: "Sho'rvalar", kitchenSection: '1-taom' },
  { id: 'c4', name: 'Asosiy taomlar', kitchenSection: '2-taom' },
  { id: 'c5', name: 'Non', kitchenSection: null },
];

const products: DBProduct[] = [
  { id: 'p_tea', name: 'Ko‘k choy', category: 'Choylar', price: 10000 },
  { id: 'p_soup', name: 'Mastava', category: "Sho'rvalar", price: 30000 },
  { id: 'p_osh', name: 'Osh', category: 'Asosiy taomlar', price: 45000 },
  { id: 'p_non', name: 'Non', category: 'Non', price: 5000 },
];

describe('extractKitchenSections', () => {
  it('takroriylarsiz va kategoriya tartibida bo‘limlarni qaytaradi', () => {
    expect(extractKitchenSections(categories)).toEqual(['Bar', '1-taom', '2-taom']);
  });

  it('bo‘lim belgilanmagan kafeda bo‘sh massiv qaytaradi', () => {
    expect(extractKitchenSections([{ id: '1', name: 'Taomlar' }])).toEqual([]);
  });
});

describe('splitItemsByKitchenSection', () => {
  it('bo‘lim belgilanmagan kafeda barcha taomlar bitta umumiy chekda qoladi', () => {
    const plainCats: DBCategory[] = [{ id: 'c1', name: 'Choylar' }, { id: 'c2', name: 'Asosiy taomlar' }];
    const items = [
      { productId: 'p_tea', name: 'Ko‘k choy', quantity: 1 },
      { productId: 'p_osh', name: 'Osh', quantity: 2 },
    ];
    const groups = splitItemsByKitchenSection(items, products, plainCats);
    expect(groups).toHaveLength(1);
    expect(groups[0].section).toBe('');
    expect(groups[0].items).toHaveLength(2);
  });

  it('choy, sho‘rva va oshni Bar, 1-taom va 2-taom cheklariga ajratadi', () => {
    const items = [
      { productId: 'p_osh', name: 'Osh', quantity: 1 },
      { productId: 'p_tea', name: 'Ko‘k choy', quantity: 2 },
      { productId: 'p_soup', name: 'Mastava', quantity: 1 },
      { productId: 'p_non', name: 'Non', quantity: 2 },
    ];
    const groups = splitItemsByKitchenSection(items, products, categories);
    expect(groups.map((g) => g.section)).toEqual(['Bar', '1-taom', '2-taom', '']);
    expect(groups[0].items.map((i) => i.name)).toEqual(['Ko‘k choy']);
    expect(groups[1].items.map((i) => i.name)).toEqual(['Mastava']);
    expect(groups[2].items.map((i) => i.name)).toEqual(['Osh']);
    expect(groups[3].items.map((i) => i.name)).toEqual(['Non']);
  });

  it('o‘lchamli taom nomidan ham productId bo‘lmasa bo‘limni topadi', () => {
    const items = [{ name: 'Osh (Katta)', quantity: 1 }];
    const groups = splitItemsByKitchenSection(items, products, categories);
    expect(groups).toHaveLength(1);
    expect(groups[0].section).toBe('2-taom');
  });

  it('JSON satr ko‘rinishidagi items ni ham ajrata oladi', () => {
    const json = JSON.stringify([
      { productId: 'p_tea', name: 'Ko‘k choy', quantity: 1 },
      { productId: 'p_osh', name: 'Osh', quantity: 1 },
    ]);
    const groups = splitItemsByKitchenSection(json, products, categories);
    expect(groups.map((g) => g.section)).toEqual(['Bar', '2-taom']);
  });
});

describe('resolvePrinterForSection', () => {
  it('bo‘limga biriktirilgan printerni qaytaradi, bo‘lmasa asosiy printerni', () => {
    const map = { Bar: 'Bar-XP80', '1-taom': 'Kitchen-1' };
    expect(resolvePrinterForSection('Bar', map, 'Cashier-Main')).toBe('Bar-XP80');
    expect(resolvePrinterForSection('bar', map, 'Cashier-Main')).toBe('Bar-XP80');
    expect(resolvePrinterForSection('2-taom', map, 'Cashier-Main')).toBe('Cashier-Main');
    expect(resolvePrinterForSection('', map, 'Cashier-Main')).toBe('Cashier-Main');
    expect(resolvePrinterForSection('2-taom', map, '')).toBeUndefined();
  });
});
