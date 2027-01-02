import { describe, it, expect } from 'vitest';
import { asCafeSettings, asCategoryArray, asProduct, asProductArray } from './apiShapes';
import { buildVariants } from './productVariants';

describe('asProduct', () => {
  it("to'g'ri taomni o'qidi", () => {
    const p = asProduct({ id: 'p1', name: 'Osh', category: 'Asosiy', price: 35000 });
    expect(p).toEqual({ id: 'p1', name: 'Osh', category: 'Asosiy', price: 35000 });
  });

  it("serverning zaxira rasmi rasm hisoblanmaydi, haqiqiy surat esa saqlanadi", () => {
    const base = { id: 'p1', name: 'Latte', category: 'Coffee', price: 35000 };
    const photo = 'https://orderplus.uz/uploads/2026-12/latte.webp';
    expect(asProduct({ ...base, image: '/dish-placeholder.svg' })).toEqual(base);
    expect(asProduct({ ...base, image: photo })?.image).toBe(photo);
  });

  it("nomi, kategoriyasi yoki narxi bo'lmasa taom tashlanadi", () => {
    expect(asProduct({ id: 'p1', category: 'Asosiy', price: 10 })).toBeNull();
    expect(asProduct({ id: 'p1', name: 'Osh', price: 10 })).toBeNull();
    expect(asProduct({ id: 'p1', name: 'Osh', category: 'Asosiy' })).toBeNull();
    expect(asProduct(null)).toBeNull();
    expect(asProduct('Osh')).toBeNull();
  });

  /*
   * Narx matn bo'lib kelishi mumkin ("35000"). Uni tashlab yuborish
   * noto'g'ri bo'lardi: taom menyudan yo'qolardi.
   */
  it("matn bo'lib kelgan narx o'qiladi", () => {
    const p = asProduct({ id: 'p1', name: 'Osh', category: 'Asosiy', price: '35000' });
    expect(p?.price).toBe(35000);
  });

  it('buzilgan variant va qo‘shimchalar olib tashlanadi, qolgani saqlanadi', () => {
    const p = asProduct({
      id: 'p1', name: 'Osh', category: 'Asosiy', price: 30000,
      variants: [{ name: 'Katta', price: 40000 }, { name: 'Buzuq' }, 'nima bu'],
      addons: [{ name: 'Qazi', price: 10000 }, null],
    });
    expect(p?.variants).toEqual([{ name: 'Katta', price: 40000 }]);
    expect(p?.addons).toEqual([{ name: 'Qazi', price: 10000 }]);
  });

  it('isBase faqat true bo‘lganda saqlanadi (server uni rad etadi)', () => {
    const p = asProduct({
      id: 'p1', name: 'Osh', category: 'Asosiy', price: 30000,
      variants: [{ name: 'Standart', price: 30000, isBase: true }],
    });
    expect(p?.variants).toEqual([{ name: 'Standart', price: 30000, isBase: true }]);
  });

  /*
   * O'lchamlar serverdan JSON MATNI bo'lib keladi. Qo'riqchi ularni
   * tashlab yuborsa, ko'p narxli taom kassada tanlovsiz qo'shilaveradi:
   * tanlash oynasi ochilmaydi. Bu bir marta shu tarzda buzilgan edi.
   */
  it('serverning JSON matn o‘lchamlari saqlanadi', () => {
    const sizes = '[{"label":"0.5 kg","price":120000},{"label":"1 kg","price":240000}]';
    const p = asProduct({ id: 'p1', name: 'Tandir', category: 'Asosiy', price: 120000, sizes });
    expect(p?.sizes).toBe(sizes);
  });

  it('massiv ko‘rinishidagi o‘lchamlar ham saqlanadi', () => {
    const sizes = [{ label: 'Katta', price: 25000 }];
    const p = asProduct({ id: 'p1', name: 'Cacao', category: 'Ichimlik', price: 20000, sizes });
    expect(p?.sizes).toEqual(sizes);
  });

  it('o‘lcham bo‘lmasa yoki noto‘g‘ri turda bo‘lsa qo‘shilmaydi', () => {
    expect(asProduct({ id: 'p1', name: 'Osh', category: 'Asosiy', price: 30000 })?.sizes)
      .toBeUndefined();
    expect(asProduct({ id: 'p1', name: 'Osh', category: 'Asosiy', price: 30000, sizes: null })?.sizes)
      .toBeUndefined();
  });

  /*
   * Butun zanjir: server javobi → qo'riqchi → o'lchamlar ro'yxati.
   *
   * Kassir "+" ni bosganda `buildVariants` natijasi bo'sh bo'lsa, tanlash
   * oynasi ochilmaydi. Ikkalasi alohida to'g'ri bo'lib, ulanish uzilgani
   * aynan shu xatoning sababi edi.
   */
  it('ko‘p narxli taom qo‘riqchidan o‘tib o‘lchamlar ro‘yxatini beradi', () => {
    const p = asProduct({
      id: 'p1', name: 'Tandir', category: 'Asosiy', price: 120000,
      sizes: '[{"label":"0.5 kg","price":120000},{"label":"1 kg","price":240000}]',
    });
    expect(buildVariants(p!)!.map((v) => v.name)).toEqual(['0.5 kg', '1 kg']);
    expect(buildVariants(p!)!.map((v) => v.price)).toEqual([120000, 240000]);
  });
});

/*
 * Kassa mahsulotni skaner kodi bilan topadi. `asProduct` maydonlarni ro'yxat
 * bo'yicha o'tkazadi, ya'ni kod bu yerda sanalmasa kassaga umuman yetib
 * kelmaydi va skanerlash hech qachon mahsulot topmaydi — xatosiz, jimgina.
 */
describe('asProduct — shtrix-kod', () => {
  const base = { id: 'p1', name: 'Suv', category: 'Ichimliklar', price: 5000 };

  it('kodni saqlaydi', () => {
    expect(asProduct({ ...base, barcode: '4780001234567' })?.barcode).toBe('4780001234567');
  });

  it('chetidagi bo‘shliqni olib tashlaydi', () => {
    expect(asProduct({ ...base, barcode: ' 4780001234567 ' })?.barcode).toBe('4780001234567');
  });

  it('bo‘sh, null yoki matn bo‘lmagan kodda maydon umuman qo‘yilmaydi', () => {
    expect('barcode' in (asProduct({ ...base, barcode: '' }) ?? {})).toBe(false);
    expect('barcode' in (asProduct({ ...base, barcode: null }) ?? {})).toBe(false);
    expect('barcode' in (asProduct({ ...base, barcode: 123 }) ?? {})).toBe(false);
  });
});

describe('asProductArray', () => {
  it("ro'yxat bo'lmasa null — chaqiruvchi eski menyuni saqlaydi", () => {
    expect(asProductArray({ xato: 'javob' })).toBeNull();
    expect(asProductArray('xato')).toBeNull();
  });

  it("bo'sh ro'yxat — haqiqiy javob, o'sha holicha qaytadi", () => {
    expect(asProductArray([])).toEqual([]);
  });

  it('buzilgan yozuv tashlanadi, qolgan menyu ishlaydi', () => {
    const list = asProductArray([
      { id: 'p1', name: 'Osh', category: 'Asosiy', price: 35000 },
      { id: 'p2', name: 'Choy' },
    ]);
    expect(list?.map((p) => p.id)).toEqual(['p1']);
  });
});

describe('asCategoryArray', () => {
  it("nomi yo'q kategoriya tashlanadi, id o'rniga nom ishlatiladi", () => {
    const list = asCategoryArray([{ name: 'Asosiy' }, { id: 'x' }]);
    expect(list).toEqual([{ id: 'Asosiy', name: 'Asosiy' }]);
  });
});

describe('asCafeSettings', () => {
  it("xizmat haqi foizi o'qiladi va chegaralanadi", () => {
    expect(asCafeSettings({ serviceFeePercent: 10 })?.serviceFeePercent).toBe(10);
    expect(asCafeSettings({ serviceFeePercent: '10' })?.serviceFeePercent).toBe(10);
    // Manfiy yoki 100 dan katta foiz chekni buzardi.
    expect(asCafeSettings({ serviceFeePercent: -5 })?.serviceFeePercent).toBeUndefined();
    expect(asCafeSettings({ serviceFeePercent: 150 })?.serviceFeePercent).toBeUndefined();
    expect(asCafeSettings({ serviceFeePercent: 'salom' })?.serviceFeePercent).toBeUndefined();
  });

  it("kafe nomi va manzili o'qiladi, bo'sh qiymat tashlanadi", () => {
    const s = asCafeSettings({ name: 'UzBecano', address: '', logo: '  ' });
    expect(s?.name).toBe('UzBecano');
    expect(s?.address).toBeUndefined();
    expect(s?.logo).toBeUndefined();
  });

  it("obyekt bo'lmasa null", () => {
    expect(asCafeSettings(null)).toBeNull();
    expect(asCafeSettings([])).toBeNull();
  });
});
