// ESC/POS Thermal Printer Driver
// (Web Bluetooth, Web Serial, system spooler on desktop, and browser print)

import { IS_DESKTOP_APP } from '../constants';
import { GLOBAL_KEYS, readJson, writeJson } from './storage';
import { activeLocale, translate, translator } from './i18n/translate';
import { monthName } from './i18n/months';
import type { Locale } from './i18n/locales';
import { formatClock } from './timeFormat';
import { resolvePrinterForSection, splitItemsByKitchenSection } from './kitchenRouting';
import type { DBCategory, DBProduct } from '../types';

export interface PrinterSettings {
  mode: 'browser' | 'bluetooth' | 'serial';
  /**
   * Desktop ilovada chek yuboriladigan tizim printeri.
   *
   * Bo'sh bo'lsa tizimning standart printeri ishlatiladi — bitta chek
   * printeri bo'lgan kafeda hech nima sozlash kerak emas.
   */
  systemPrinterName?: string;
  /**
   * Oshxona bo'limi (masalan "Bar", "1-taom", "2-taom") -> tizim printeri nomi.
   * Bo'sh yoki ko'rsatilmagan bo'lim asosiy `systemPrinterName` printerida chiqadi.
   */
  sectionPrinters?: Record<string, string>;
  paperWidth: '58mm' | '80mm';
  /** Hisob yopilganda mijoz cheki o'zi chop etiladimi. */
  autoPrintReceipt: boolean;
  /**
   * QR menyudan kelgan buyurtma oshxonaga o'zi chop etiladimi.
   *
   * Kassada berilgan buyurtmaning kvitansiyasi tasdiqlashda chiqadi, QR
   * buyurtmani esa hech kim tasdiqlamaydi — kassa uni o'zi bosib chiqarmasa,
   * oshxona buyurtmani umuman ko'rmaydi.
   *
   * Sozlama qurilmaniki: kafeda ikkinchi kassa paydo bo'lganda ikkalasi ham
   * bir xil buyurtmani so'rab turadi va oshxonaga har bir buyurtmadan ikkita
   * qog'oz chiqadi. O'shanda buni faqat bitta kassada yoqib qo'yiladi.
   */
  autoPrintQrKitchenSlip: boolean;
  headerText: string;
  footerText: string;
  openCashDrawer: boolean;
}

/*
 * Sarlavha va pastki yozuv BO'SH keladi.
 *
 * Ilgari ular o'zbekcha matn bilan to'lgan edi va chek ruschaga o'tganda
 * ham "Xush kelibsiz!" bo'lib chiqaverardi. Endi bo'sh qiymat "kafe o'zi
 * yozmagan" degani va o'rniga lug'atdagi salom bosiladi — ya'ni til bilan
 * birga o'zgaradi. Kafe o'z matnini yozsa, u tarjima qilinmaydi: bu
 * ma'lumot, tarjima emas.
 */
export const DEFAULT_PRINTER_SETTINGS: PrinterSettings = {
  mode: 'browser',
  systemPrinterName: '',
  sectionPrinters: {},
  paperWidth: '80mm',
  autoPrintReceipt: true,
  autoPrintQrKitchenSlip: true,
  headerText: '',
  footerText: '',
  openCashDrawer: false,
};

/**
 * Hech kim yozmagan, shunchaki eski standart bo'lgani uchun diskda yotgan
 * matnlar. Sozlamalar oynasida boshqa narsa (masalan avto-chop etish)
 * o'zgartirilganda butun obyekt saqlanadi, ya'ni bu matnlar hech qachon
 * terilmagan bo'lsa ham yozilib qolgan. Ular bo'sh deb qaraladi.
 */
const LEGACY_DEFAULT_TEXTS = new Set(['Xush kelibsiz!', 'Tashrifingiz uchun rahmat!']);

// Bluetooth device instance cache
//
// `activeBluetoothDevice` ataylab saqlanadi: u o'qilmasa ham, ulanish ochiq
// turishi shu havolaga bog'liq — ya'ni obyektni yig'ib yuborilsa, printer
// aloqasi uzilishi mumkin. Shu sababli lint bu qatorni ishlatilmagan deb
// hisoblamasin.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
let activeBluetoothDevice: any = null;
let activeBluetoothCharacteristic: any = null;
let activeSerialPort: any = null;

export function getPrinterSettings(): PrinterSettings {
  const saved = readJson<Partial<PrinterSettings>>(GLOBAL_KEYS.printerSettings, {});
  const merged = { ...DEFAULT_PRINTER_SETTINGS, ...saved };
  if (LEGACY_DEFAULT_TEXTS.has(merged.headerText)) merged.headerText = '';
  if (LEGACY_DEFAULT_TEXTS.has(merged.footerText)) merged.footerText = '';
  return merged;
}

export function savePrinterSettings(settings: PrinterSettings) {
  writeJson(GLOBAL_KEYS.printerSettings, settings);
}

// ESC/POS Byte Commands
const ESC = 0x1B;
const GS = 0x1D;

/*
 * Termal printer UTF-8 tushunmaydi.
 *
 * U bir baytli kod sahifasi bilan ishlaydi va qaysi biri ekanini `ESC t n`
 * aytadi. Ilgari matn TextEncoder orqali UTF-8 bo'lib ketardi: lotin
 * harflari tasodifan to'g'ri chiqardi, kirill va o'zbekcha `oʻ`/`gʻ` esa
 * axlat bo'lardi. Ustiga-ustak ustunlar belgi soni bo'yicha tekislanardi,
 * printer esa baytlarni sanaydi — ko'p baytli matnda ustunlar siljirdi.
 *
 * Yechim: CP866 (ESC t 17) tanlanadi — kirillni qo'llab-quvvatlaydigan eng
 * keng tarqalgan sahifa — va matn shu sahifaga o'giriladi. Unda yo'q
 * belgilar (`ʻ`, tire, tirnoq) ASCII muqobiliga almashtiriladi.
 */
const CP866_CYRILLIC = 'АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдежзийклмнопрстуфхцчшщъыьэюя';

/** Kod sahifasida yo'q, lekin matnda tez-tez uchraydigan belgilar. */
const ASCII_FALLBACKS: Record<string, string> = {
  '\u02BB': "'", '\u02BC': "'", '\u2018': "'", '\u2019': "'",
  '\u201C': '"', '\u201D': '"',
  '\u2013': '-', '\u2014': '-', '\u2212': '-',
  '\u00A0': ' ', '\u2026': '...',
  // CP866 da № belgisi 0xFC da turadi, lekin printer haqiqatda qaysi
  // kod jadvalini yuklaganini bilmaymiz — chekning qolgan hammasi ASCII.
  // Shuning uchun uni asosiy chekdagi "Chek No" bilan bir xil yozamiz.
  '\u2116': 'No',
};

function toCp866(str: string): number[] {
  const out: number[] = [];
  for (const ch of str.normalize('NFC')) {
    const mapped = ASCII_FALLBACKS[ch] ?? ch;
    for (const c of mapped) {
      const code = c.charCodeAt(0);
      if (code < 0x80) { out.push(code); continue; }
      const idx = CP866_CYRILLIC.indexOf(c);
      if (idx >= 0) {
        // CP866: А-п = 0x80-0xAF, р-я = 0xE0-0xEF
        out.push(idx < 48 ? 0x80 + idx : 0xE0 + (idx - 48));
        continue;
      }
      if (c === 'Ё') { out.push(0xF0); continue; }
      if (c === 'ё') { out.push(0xF1); continue; }
      out.push(0x3F); // '?'
    }
  }
  return out;
}

/** Chop etilgandagi haqiqiy ustun kengligi (belgi soni emas, bayt soni). */
function printedWidth(str: string): number {
  return toCp866(str).length;
}

class EscPosEncoder {
  private buffer: number[] = [];

  init() {
    this.buffer.push(ESC, 0x40); // Initialize printer
    this.buffer.push(ESC, 0x74, 17); // ESC t 17 -> CP866
    return this;
  }

  align(align: 'left' | 'center' | 'right') {
    const n = align === 'center' ? 1 : align === 'right' ? 2 : 0;
    this.buffer.push(ESC, 0x61, n);
    return this;
  }

  /**
   * Shriftni tanlaydi. Font B tor va past (58mm da 42 ustun, Font A da 32) —
   * to'rt ustunli jadval faqat shu shrift bilan tor qog'ozga sig'adi.
   */
  font(name: 'A' | 'B') {
    this.buffer.push(ESC, 0x4d, name === 'B' ? 1 : 0);
    return this;
  }

  /**
   * Satrlar orasidagi masofa (nuqtalarda).
   *
   * `null` — printerning standarti (`ESC 2`, taxminan 30 nuqta). Katta qiymat
   * chekni siyraklashtiradi: mayda emas, katta shriftda ham satrlar bir-biriga
   * yopishmaydi.
   */
  lineSpacing(dots: number | null) {
    if (dots === null) this.buffer.push(ESC, 0x32);
    else this.buffer.push(ESC, 0x33, Math.max(0, Math.min(255, Math.round(dots))));
    return this;
  }

  bold(enable: boolean) {
    this.buffer.push(ESC, 0x45, enable ? 1 : 0);
    return this;
  }

  size(widthMultiplier: 1 | 2, heightMultiplier: 1 | 2) {
    const n = ((widthMultiplier - 1) << 4) | (heightMultiplier - 1);
    this.buffer.push(GS, 0x21, n);
    return this;
  }

  text(str: string) {
    for (const b of toCp866(str)) this.buffer.push(b);
    return this;
  }

  line(str: string = '') {
    if (str) this.text(str);
    this.buffer.push(0x0A); // Line feed
    return this;
  }

  /**
   * `cols` — qog'oz kengligi emas, HOZIRGI shriftdagi ustunlar soni: Font B
   * ga o'tilganda bir xil qog'ozga ko'proq belgi sig'adi va chiziq qog'oz
   * o'rtasida uzilib qolmasligi kerak.
   */
  divider(cols: number) {
    this.align('center');
    this.line('-'.repeat(cols));
    this.align('left');
    return this;
  }

  /** Poster uslubidagi siyrak punktir — metadata blokini taomlardan ajratadi. */
  dashDivider(cols: number) {
    this.align('left');
    this.line('- '.repeat(Math.floor(cols / 2)).trimEnd());
    return this;
  }

  /**
   * Monoxrom rasterni GS v 0 bilan chop etadi.
   *
   * Eski `ESC *` rejimi emas: u rasmni satrma-satr yuboradi va ko'p
   * printerlarda satrlar orasida oq chiziq qoldiradi. GS v 0 butun blokni
   * bitta buyruq bilan oladi.
   */
  raster(img: { width: number; height: number; data: Uint8Array }) {
    const bytesPerRow = img.width / 8;
    this.buffer.push(GS, 0x76, 0x30, 0);
    this.buffer.push(bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff);
    this.buffer.push(img.height & 0xff, (img.height >> 8) & 0xff);
    for (const b of img.data) this.buffer.push(b);
    return this;
  }

  twoColumn(left: string, right: string, paperWidth: '58mm' | '80mm' = '58mm') {
    const totalCols = paperWidth === '80mm' ? 48 : 32;
    // Kenglik chop etiladigan baytlar bo'yicha o'lchanadi: `.length` UTF-16
    // birliklarini sanaydi va kirill matnda ustunlarni siljitib yuborardi.
    const spaceCount = Math.max(1, totalCols - printedWidth(left) - printedWidth(right));
    this.line(left + ' '.repeat(spaceCount) + right);
    return this;
  }

  feed(lines: number = 3) {
    for (let i = 0; i < lines; i++) this.buffer.push(0x0A);
    return this;
  }

  cut() {
    this.feed(3);
    this.buffer.push(GS, 0x56, 66, 0); // Partial cut
    return this;
  }

  kickDrawer() {
    this.buffer.push(ESC, 0x70, 0, 25, 250); // Open cash drawer
    return this;
  }

  encode(): Uint8Array {
    return new Uint8Array(this.buffer);
  }
}

// 1. Connect Bluetooth Printer
export async function connectBluetoothPrinter(): Promise<string> {
  if (typeof navigator === 'undefined' || !(navigator as any).bluetooth) {
    // Xabar `e.message` bo'lib sozlamalar oynasiga chiqadi, ya'ni u
    // kassirning yozuvi — tarjima qilinadi.
    throw new Error(translate(activeLocale(), 'printer.noWebBluetooth'));
  }

  const device = await (navigator as any).bluetooth.requestDevice({
    filters: [
      { services: ['000018f0-0000-1000-8000-00805f9b34fb'] },
      { services: ['0000ffe0-0000-1000-8000-00805f9b34fb'] },
      { services: ['e7810a01-73ae-499d-8c15-faa9aef0c3f2'] },
      { namePrefix: 'Printer' },
      { namePrefix: 'POS' },
      { namePrefix: 'XP' },
      { namePrefix: 'RP' },
      { namePrefix: 'MPT' },
    ],
    optionalServices: [
      '000018f0-0000-1000-8000-00805f9b34fb',
      '0000ffe0-0000-1000-8000-00805f9b34fb',
      'e7810a01-73ae-499d-8c15-faa9aef0c3f2',
      '49535343-fe7d-4ae5-8fa9-9fafd205e455',
    ],
  });

  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();

  for (const service of services) {
    try {
      const characteristics = await service.getCharacteristics();
      for (const char of characteristics) {
        if (char.properties.write || char.properties.writeWithoutResponse) {
          activeBluetoothDevice = device;
          activeBluetoothCharacteristic = char;
          return device.name || 'Bluetooth Printer';
        }
      }
    } catch {}
  }

  throw new Error("Printerning yozish kanali topilmadi");
}

// 2. Connect Serial/USB Printer
export async function connectSerialPrinter(): Promise<string> {
  if (typeof navigator === 'undefined' || !(navigator as any).serial) {
    throw new Error("Ushbu brauzerda Web Serial / USB qo'llab-quvvatlanmaydi.");
  }

  const port = await (navigator as any).serial.requestPort();
  await port.open({ baudRate: 9600 });
  activeSerialPort = port;
  return 'USB / Serial Printer';
}

// Raw Send to Connected Device
async function sendRawToPrinter(bytes: Uint8Array): Promise<boolean> {
  // Try Bluetooth first if active
  if (activeBluetoothCharacteristic) {
    try {
      const chunkSize = 512;
      const useNoResponse = activeBluetoothCharacteristic.properties?.writeWithoutResponse;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        const chunk = bytes.slice(i, i + chunkSize);
        if (useNoResponse) {
          await activeBluetoothCharacteristic.writeValueWithoutResponse(chunk);
        } else {
          await activeBluetoothCharacteristic.writeValue(chunk);
        }
      }
      return true;
    } catch (e) {
      console.warn("Bluetooth send failed, reconnecting or falling back:", e);
    }
  }

  // Try Serial next
  if (activeSerialPort && activeSerialPort.writable) {
    try {
      const writer = activeSerialPort.writable.getWriter();
      await writer.write(bytes);
      writer.releaseLock();
      return true;
    } catch (e) {
      console.warn("Serial send failed:", e);
    }
  }

  return false;
}

// Build ESC/POS Customer Receipt
/**
 * Buyurtma taomlarini har qanday ko'rinishdan massivga keltiradi.
 *
 * Server (va localStorage) `items` ni JSON matn sifatida saqlaydi. Ilgari bu
 * yerda `order.items || []` yozilgan edi: matn massiv emas, lekin u ham
 * iteratsiya qilinadi — chekka har bir harf uchun bittadan "Taom / 0 so'm"
 * qatori tushardi, haqiqiy taomlar esa umuman chiqmasdi.
 */
/**
 * Taomning chekda ko'rinadigan nomi — o'lchami bilan.
 *
 * Kassa o'lchamni nomning ichiga yozadi ("Latte (Standart)"), QR menyu esa
 * nomni toza qoldirib, o'lchamni alohida `selectedSize` maydoniga soladi:
 * narxni server o'zi tekshiradi va nomga ishonmaydi. Natijada QR orqali
 * berilgan buyurtmaning chekida o'lcham umuman ko'rinmasdi — bir xil nomli
 * ikki xil narxdagi ikki qator.
 */
function itemName(it: any, fallback: string): string {
  const base = String(it?.product?.name || it?.name || fallback).trim();
  const size = String(
    it?.selectedSize?.label ?? it?.selectedSize ?? it?.size ?? '',
  ).trim();
  if (!size) return base;
  // Kassa yo'lida o'lcham allaqachon nomda: ikkinchi marta qo'shilmasin.
  if (base.toLowerCase().includes(size.toLowerCase())) return base;
  return `${base} (${size})`;
}

/**
 * Taomga yozilgan izoh.
 *
 * Kassa `note`, server esa `notes` deb saqlaydi. Bittasini o'qib, ikkinchisini
 * unutish izohni jimgina yo'qotadi — oshxonada bu xato taom degani.
 */
function itemNote(it: any): string {
  return String(it?.note ?? it?.notes ?? '').trim();
}

/**
 * Qator saboymi — uyga olib ketiladimi.
 *
 * Oshxona uchun bu izohdan muhimroq: taom idishga solinadimi yoki tovoqda
 * beriladimi. Shuning uchun u izohning ichiga matn bo'lib emas, alohida
 * satr bo'lib bosiladi va izohdan OLDIN turadi.
 */
function isTakeaway(it: any): boolean {
  return it?.takeaway === true;
}

function normalizeItems(items: any): any[] {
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
 * Chekning yuqorisiga bosiladigan logotip.
 *
 * Rasm dekodlash asinxron, chek yig'ish esa sinxron (uchta chaqiruvchi ham
 * baytlarni darhol kutadi). Shuning uchun dekodlangan rasm shu yerda saqlanadi
 * va rasterga aylantirish chek yig'ilayotganda, qog'oz kengligiga qarab
 * bajariladi — canvas amallari rasm tayyor bo'lgach sinxron.
 */
let receiptLogo: HTMLImageElement | null = null;
let receiptLogoSrc = '';

function loadCorsImage(src: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('logotip yuklanmadi'));
    img.src = src;
  });
}

export async function setReceiptLogo(src: string): Promise<void> {
  receiptLogoSrc = src || '';
  if (typeof document === 'undefined' || !src) {
    receiptLogo = null;
    return;
  }
  try {
    receiptLogo = await loadCorsImage(src);
  } catch {
    if (src !== '/receipt-logo.png') {
      try {
        receiptLogo = await loadCorsImage('/receipt-logo.png');
      } catch {
        receiptLogo = null;
      }
    } else {
      receiptLogo = null;
    }
  }
}

/**
 * Logotipni 1-bitli rasterga aylantiradi.
 *
 * Ditherlash ataylab qilinmagan: termal printerda logotip kabi qat'iy
 * shakllar ditherlanganda kulrang "shovqin" bo'lib chiqadi. Oddiy chegara
 * (threshold) qora belgini qora, oqni oq qoldiradi.
 */
function rasterizeLogo(img: HTMLImageElement, dotWidth: number): { width: number; height: number; data: Uint8Array } | null {
  if (typeof document === 'undefined') return null;
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;
  if (!naturalW || !naturalH) return null;

  // Kenglik 8 ga karrali bo'lishi shart: GS v 0 satrni to'liq baytlarda oladi.
  const width = Math.max(8, Math.floor(dotWidth / 8) * 8);
  let height = Math.round((naturalH / naturalW) * width);
  if (height < 1) return null;
  if (height > MAX_LOGO_DOTS) height = MAX_LOGO_DOTS;

  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    // Shaffof fon oq bo'lsin — aks holda alfa kanali qora bo'lib bosiladi.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const px = ctx.getImageData(0, 0, width, height).data;
    const bytesPerRow = width / 8;
    const data = new Uint8Array(bytesPerRow * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        if (lum < LOGO_THRESHOLD) {
          data[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
        }
      }
    }
    return { width, height, data };
  } catch {
    // Tainted canvas yoki xotira yetishmasligi — logotipsiz davom etamiz.
    return null;
  }
}

/**
 * Satr qadami nuqtalarda — harfning balandligi emas, satrdan satrga masofa.
 *
 * Font A harfi 24 nuqta baland, ikki barobar balandlikda esa 48. Printerning
 * standart ~30 nuqtalik qadami ikkinchisidan KICHIK, ya'ni yirik satr o'zidan
 * keyingisiga tegib ketardi. Qadam endi ikkalasida ham harf balandligidan
 * ancha katta: qog'ozda satrlar yopishmaydi, chek "nafas oladi".
 */
const LINE_DOTS = 52;
const BIG_LINE_DOTS = 84;

/** Logotip balandligi cheki: undan kattasi qog'ozni behuda yeydi. */
const MAX_LOGO_DOTS = 160;
/** Yorug'lik chegarasi: bundan qorasi bosiladi. */
const LOGO_THRESHOLD = 170;

/**
 * Matnni ustun kengligiga sig'diradi.
 *
 * Kenglik chop etiladigan baytlarda o'lchanadi (`printedWidth`), chunki
 * kirill harfi CP866 da bitta bayt, UTF-16 da esa `.length` uni ham bitta
 * deb sanaydi-yu, aralash matnda ustunlar siljib ketadi.
 */
function wrapText(str: string, cols: number): string[] {
  const words = String(str).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [''];
  const lines: string[] = [];
  let line = '';
  for (let word of words) {
    // Ustundan uzun bitta so'z — bo'g'inlab bo'lmaydi, majburan kesamiz.
    while (printedWidth(word) > cols) {
      if (line) { lines.push(line); line = ''; }
      let cut = '';
      for (const ch of word) {
        if (printedWidth(cut + ch) > cols) break;
        cut += ch;
      }
      lines.push(cut);
      word = word.slice(cut.length);
    }
    const candidate = line ? `${line} ${word}` : word;
    if (printedWidth(candidate) > cols) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Matnni ustun kengligiga o'ngga tekislaydi. */
function padStartTo(str: string, cols: number): string {
  const pad = cols - printedWidth(str);
  return pad > 0 ? ' '.repeat(pad) + str : str;
}

/** Matnni ustun kengligiga chapga tekislaydi. */
function padEndTo(str: string, cols: number): string {
  const pad = cols - printedWidth(str);
  return pad > 0 ? str + ' '.repeat(pad) : str;
}

/**
 * Qog'ozga sig'adigan ustunlar soni.
 *
 * Font A — 12 nuqta kenglikdagi harf, Font B — 9 nuqta. Ya'ni shriftni
 * almashtirish qog'ozni kengaytirish bilan barobar: 58mm da 32 o'rniga 42
 * ustun, va taom nomiga 12 emas 20 belgi qoladi.
 */
function columnsFor(paperWidth: '58mm' | '80mm', font: 'A' | 'B'): number {
  if (font === 'B') return paperWidth === '80mm' ? 64 : 42;
  return paperWidth === '80mm' ? 48 : 32;
}

/**
 * Poster chekidagi kabi sana.
 *
 * Joy yetsa oy nomi bilan: "01 sentabr 2026 20:43" (21 belgi). Sig'masa
 * raqamli: "01.09.2026 20:43" (16). Qaror qog'ozdan emas, qiymat ustunining
 * kengligidan kelib chiqadi — Font B da tor qog'ozga ham uzun shakl sig'adi.
 *
 * Oy nomi tilga qarab: "01 sentabr", "01 сентября", "01 September".
 */
function fmtReceiptDate(d: Date, long: boolean, locale: Locale): string {
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (long) return `${day} ${monthName(locale, d.getMonth())} ${d.getFullYear()} ${hh}:${mm}`;
  return `${day}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()} ${hh}:${mm}`;
}

function fmtPrice(val: number): string {
  return Math.round(Number(val) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** Satr ichidagi bir bo'lak: qalinligi va kattaligi o'ziga xos bo'lishi mumkin. */
type ReceiptSegment = { text: string; bold?: boolean; big?: boolean };

/**
 * Chek maketining bitta satri.
 *
 * `banner` — qog'oz o'rtasiga tekislanadigan erkin matn (kafe nomi, pastki
 * yozuv), `row` — ustunlarga to'ldirilgan satr, `logo` — rasm.
 */
type ReceiptLine =
  | { kind: 'logo' }
  | { kind: 'banner'; text: string; bold?: boolean; big?: boolean }
  | { kind: 'row'; segments: ReceiptSegment[] };

interface ReceiptLayout {
  /** Satr kengligi belgilarda — 58mm da 32, 80mm da 48. */
  cols: number;
  lines: ReceiptLine[];
  openCashDrawer: boolean;
}

/**
 * Chek maketi — Poster POS chekiga qarab qurilgan.
 *
 * Maket ataylab baytlardan ajratilgan: xuddi shu tavsifdan ham termal
 * printerga ESC/POS, ham brauzer chop etishiga HTML chiqadi. Ilgari brauzer
 * cheki alohida React komponentida yozilgan edi va ikkalasi bir-biridan
 * uzoqlashib ketgandi — qog'ozdan ikki xil chek chiqardi.
 *
 * Asosiy tamoyil: ustunlar KATTALIK bilan emas, QALINLIK bilan ajratiladi.
 * Yorliqlar qalin, qiymatlar oddiy, hammasi bitta o'lchamda; faqat to'lanishi
 * kerak summa yirik. Poster ham shunday qiladi.
 */
function buildReceiptLayout(
  order: any,
  cafeName: string,
  settings: PrinterSettings,
  locale: Locale,
): ReceiptLayout {
  const t = translator(locale);
  const is80 = settings.paperWidth === '80mm';
  const cols = columnsFor(settings.paperWidth, 'A');
  const labelCol = is80 ? 16 : 14;
  const qtyCol = 4;
  const priceCol = is80 ? 11 : 9;
  const totalCol = is80 ? 13 : 11;
  // 80mm qog'ozda soni/narxi/jami nomdan keyin bitta satrga sig'adi (48 - 28
  // = 20 belgi nomga). 58mm da esa nomga 8 belgi qolardi, shuning uchun u
  // yerda raqamlar nomning ostiga tushadi.
  const nameCol = cols - qtyCol - priceCol - totalCol;
  const inlineNumbers = nameCol >= 18;
  const longDate = cols - labelCol >= 22;

  const lines: ReceiptLine[] = [];
  const push = (segments: ReceiptSegment[]) => lines.push({ kind: 'row', segments });

  /** Ustun kengligiga to'ldirilgan oddiy satr. */
  const row = (str: string = '') => push([{ text: padEndTo(str, cols) }]);

  /**
   * Taomlar jadvalining satri — oddiy balandlikda.
   *
   * ESC/POS da oraliq o'lcham yo'q: Font A dan keyingi qadam aynan 2 barobar,
   * va jadval o'sha qadamga qo'yilganda chek haddan tashqari yirik chiqdi —
   * sarlavha qatori pastdagi taom qatoriga kirib ketardi. Jadval yuqoridagi
   * tamoyilga qaytdi: ustunlar qalinlik bilan ajraladi, yiriklik esa faqat
   * to'lanishi kerak summada qoladi.
   */
  const bodyRow = (str: string) => row(str);

  /**
   * "Nomi<bo'shliq>Qiymat" — yorliq qalin, qiymat qat'iy ustundan boshlanadi.
   *
   * Oddiy balandlikda: metadata chekni qidirganda bir marta o'qiladi, taom va
   * narx esa har safar. Yiriklikni ikkalasiga berish chekni ikki barobar
   * uzaytiribgina qo'yardi.
   */
  const metaRow = (label: string, value: string) => {
    // Yorliq ustundan uzun bo'lsa (masalan "Xizmat haqi (10%)"), ustun o'sha
    // satr uchun kengayadi: aks holda yorliq bilan qiymat bo'shliqsiz
    // yopishib, "Xizmat haqi (10%)8 300" bo'lib chiqardi.
    const col = Math.max(labelCol, printedWidth(label) + 2);
    const valueLines = wrapText(value, cols - col);
    push([
      { text: padEndTo(label, col), bold: true },
      { text: padEndTo(valueLines[0], cols - col) },
    ]);
    for (const extra of valueLines.slice(1)) {
      row(' '.repeat(col) + extra);
    }
  };

  /** "JAMI ......... 80 000 so'm" — nuqtali chiziq ikki chekkani bog'laydi. */
  const totalRow = (left: string, right: string) => {
    const gap = Math.max(1, cols - printedWidth(left) - printedWidth(right) - 2);
    push([
      { text: left, bold: true },
      { text: ` ${'.'.repeat(gap)} ` },
      { text: right, bold: true, big: true },
    ]);
  };

  // 1. Logotip va kafe nomi
  lines.push({ kind: 'logo' });
  lines.push({ kind: 'banner', text: cafeName || 'INCOME', bold: true, big: true });
  lines.push({ kind: 'banner', text: settings.headerText || t('print.welcome') });
  row();

  // 2. Metadata bloki
  const openedAt = new Date(order.createdAt || Date.now());
  const printedAt = new Date();

  const rawTable = String(order.tableNumber || '').trim();
  const cleanTable = rawTable.replace(/^stol\s*:?\s*/i, '');
  // Kunlik tartib raqami serverdan keladi. Oflayn buyurtmada u hali yo'q —
  // o'shanda id ning oxiri bosiladi: chiroyli emas, lekin qo'llab-quvvatlashda
  // buyurtmani topish uchun yetarli va hech qachon boshqa chek bilan
  // adashmaydi.
  const dailyNumber = Number(order.dailyNumber ?? order.orderNumber);
  const checkNum = dailyNumber > 0
    ? String(dailyNumber)
    : String(order.id || '').slice(-4).toUpperCase();

  metaRow(t('print.checkNo'), checkNum);
  // Kassada olib ketish oqimi yo'q — har bir buyurtma stolga yoziladi.
  metaRow(t('print.type'), t('print.dineIn'));
  /*
   * Chekni kim bergani.
   *
   * `closedBy` BIRINCHI. Sabab: `waiterName` serverda umuman saqlanmaydi —
   * `Order` jadvalida bunday ustun yo'q. Ya'ni chek kassaning o'z
   * xotirasidan emas, serverdan olingan buyurtmadan bosilganda bu maydon
   * doim bo'sh keladi va chekda zaxira "Admin" chiqardi.
   *
   * Aynan shu yo'l ofitsiantning telefonidagi cheklarga tegishli: telefon
   * printerga tega olmaydi, chek navbatga yoziladi va uni kassa serverdagi
   * nusxadan bosadi. Natijada telefonda buyurtma olib yopgan ofitsiantning
   * ismi chekka tushmasdi.
   *
   * `closedBy` ni esa server yozadi va aynan yopgan odamning sessiyasidan
   * oladi — mijoz yuborgan nomga ishonilmaydi. Yopilmagan chekda u bo'sh,
   * o'shanda kassaning o'zidagi `waiterName` ishlaydi.
   */
  metaRow(t('print.waiter'), order.closedBy || order.waiterName || 'Admin');
  metaRow(t('print.opened'), fmtReceiptDate(openedAt, longDate, locale));
  metaRow(t('print.printed'), fmtReceiptDate(printedAt, longDate, locale));
  if (cleanTable) {
    metaRow(t('print.tableNo'), cleanTable);
  }

  row('- '.repeat(Math.floor(cols / 2)).trimEnd());

  // 3. Taomlar jadvali
  push([{
    text: inlineNumbers
      ? padEndTo(t('print.colName'), nameCol) + padStartTo(t('print.colQty'), qtyCol) +
        padStartTo(t('print.colPrice'), priceCol) + padStartTo(t('print.colSum'), totalCol)
      : padEndTo(t('print.colName'), cols - totalCol) + padStartTo(t('print.colSum'), totalCol),
    bold: true,
  }]);

  // Sarlavha bilan birinchi taom orasidagi bo'sh satr. Ikkalasi endi bir xil
  // o'lchamda bo'lgani uchun qog'ozda bir-biriga yopishib ko'rinardi:
  // qayeri sarlavha, qayeri taom — bir qarashda ajralmasdi.
  row();

  const items = normalizeItems(order.items);
  items.forEach((it: any, idx: number) => {
    const name = itemName(it, t('print.unnamed'));
    const qty = Number(it.quantity || 1);
    const price = Number(it.unitPrice || it.price || 0);
    const sum = Number(it.total || qty * price);

    if (inlineNumbers) {
      const numbers =
        padStartTo(String(qty), qtyCol) +
        padStartTo(fmtPrice(price), priceCol) +
        padStartTo(fmtPrice(sum), totalCol);
      // Raqamlar nomning BIRINCHI qatoriga tekislanadi, davomi pastda qoladi.
      const nameLines = wrapText(name, nameCol);
      bodyRow(padEndTo(nameLines[0], nameCol) + numbers);
      for (const extra of nameLines.slice(1)) bodyRow(extra);
    } else {
      for (const nameLine of wrapText(name, cols)) bodyRow(nameLine);
      const calc = `  ${qty} x ${fmtPrice(price)}`;
      bodyRow(padEndTo(calc, cols - totalCol) + padStartTo(fmtPrice(sum), totalCol));
    }

    if (isTakeaway(it)) bodyRow(`  * ${t('print.takeaway')}`);

    const note = itemNote(it);
    if (note) {
      for (const noteLine of wrapText(`* ${t('print.note')}: ${note}`, cols - 2)) {
        bodyRow('  ' + noteLine);
      }
    }

    // Taomlar orasidagi ajratuvchi. Uzun nom ikki satrga bo'linadi va
    // izoh ham o'z satrini oladi, ya'ni qaysi raqam qaysi taomniki
    // ekani chiziqchasiz bilinmaydi. Oxirgisidan keyin qo'yilmaydi:
    // jadvalni yopadigan chiziq allaqachon pastda turibdi.
    if (idx < items.length - 1) row('-'.repeat(cols));
  });

  row('-'.repeat(cols));

  // 4. Hisob-kitob
  const subtotal = items.reduce((acc: number, i: any) => acc + (i.quantity || 1) * (i.unitPrice || i.price || 0), 0);
  const serviceFee = Number.isFinite(Number(order.serviceFee)) ? Number(order.serviceFee) : 0;
  const discount = Number(order.discount) || 0;
  const total = Number.isFinite(Number(order.total)) ? Number(order.total) : subtotal + serviceFee - discount;
  const feePercent = subtotal > 0 ? Math.round((serviceFee / subtotal) * 100) : 0;

  // Oraliq summa ko'rsatilmaydi: taomlar ustunidagi raqamlar allaqachon shu
  // yerda turibdi, pastda esa yakuniy summa — o'rtadagi uchinchi raqam
  // kassirni ham, mijozni ham chalg'itardi.
  if (discount > 0 || serviceFee > 0) {
    if (discount > 0) {
      metaRow(t('print.discount'), `-${fmtPrice(discount)}`);
    }
    if (serviceFee > 0) {
      metaRow(t('print.serviceFeePct', { n: feePercent }), fmtPrice(serviceFee));
    }
    row();
  }

  totalRow(t('print.grandTotal'), `${fmtPrice(total)} ${t('common.currency')}`);
  row('-'.repeat(cols));

  const paidCash = Number(order.cashAmount) || 0;
  const paidCard = Number(order.cardAmount) || 0;
  if (paidCash > total && (order.paymentMethod === 'naqd' || order.paymentMethod === 'cash')) {
    metaRow(t('print.paidAmount'), fmtPrice(paidCash));
    metaRow(t('print.change'), fmtPrice(paidCash - total));
  } else if (order.paymentMethod === 'aralash' && paidCash > 0 && paidCard > 0) {
    metaRow(t('common.cash'), fmtPrice(paidCash));
    metaRow(t('common.card'), fmtPrice(paidCard));
  }

  // 5. To'lov turi va pastki matn
  const paymentLabels: Record<string, string> = {
    naqd: t('print.cashUpper'),
    cash: t('print.cashUpper'),
    karta: t('print.cardUpper'),
    card: t('print.cardUpper'),
    aralash: t('print.mixedUpper'),
    qarz: t('print.debtUpper'),
  };
  // To'lov turi FAQAT ma'lum bo'lganda bosiladi.
  //
  // Ilgari noma'lum qiymat "NAQD" ga tushardi. To'lanmagan hisob ham shu
  // yo'ldan chiqadi — mijoz hisobni so'raganda — va qog'ozda "TO'LOV TURI:
  // NAQD" turardi. Mijoz karta bilan to'lasa, qo'lidagi chek yolg'on
  // gapirardi: bazada aralash, qog'ozda naqd.
  //
  // To'lanmagan hisobda bu satr umuman bo'lmasligi kerak: hali hech kim
  // hech narsa to'lamagan, ya'ni aytadigan gap yo'q.
  const payMethodStr = paymentLabels[String(order.paymentMethod)];
  if (payMethodStr) metaRow(t('print.payMethod'), payMethodStr);

  if (order.debtCustomer) {
    row('- '.repeat(Math.floor(cols / 2)).trimEnd());
    lines.push({ kind: 'banner', text: `*** ${t('print.debtUpper')} ***`, bold: true });
    metaRow(t('print.debtCustomer'), String(order.debtCustomer.name || ''));
    if (order.debtCustomer.phone) {
      metaRow(t('print.debtPhone'), String(order.debtCustomer.phone));
    }
    if (order.debtCustomer.amount) {
      metaRow(t('print.debtAmount'), `${fmtPrice(Number(order.debtCustomer.amount))} ${t('common.currency')}`);
    }
    if (order.debtCustomer.dueDate) {
      metaRow(t('print.debtDueDate'), String(order.debtCustomer.dueDate));
    }
    if (order.debtCustomer.note) {
      metaRow(t('print.note'), String(order.debtCustomer.note));
    }
    row();
    row(`${t('print.signature')}: _________________`);
  }

  row('- '.repeat(Math.floor(cols / 2)).trimEnd());
  row();
  lines.push({ kind: 'banner', text: settings.footerText || t('print.thanksBuy') });
  lines.push({ kind: 'banner', text: t('print.system') });

  return { cols, lines, openCashDrawer: !!settings.openCashDrawer };
}

/** Maketni termal printer baytlariga aylantiradi. */
export function generateEscPosReceipt(
  order: any,
  cafeName: string,
  settings: PrinterSettings,
  /* Berilmasa diskdagi tanlov olinadi: `setLocale` uni darhol yozadi, ya'ni
     ekrandagi til bilan qog'ozdagi til hech qachon ajralmaydi. */
  locale: Locale = activeLocale(),
): Uint8Array {
  const layout = buildReceiptLayout(order, cafeName, settings, locale);
  const is80 = settings.paperWidth === '80mm';
  const enc = new EscPosEncoder();
  enc.init();

  if (layout.openCashDrawer) {
    enc.kickDrawer();
  }

  // Satr aynan `cols` belgiga to'ldirilgan va markazga tekislangan holda
  // yuboriladi: printer tekislashni HAQIQIY qog'oz kengligi bo'yicha
  // hisoblaydi, shuning uchun blok 58mm da ham, 80mm da ham qog'oz o'rtasida
  // turadi va chap chetga yopishib qolmaydi.
  enc.align('center');

  for (const line of layout.lines) {
    if (line.kind === 'logo') {
      if (!receiptLogo) continue;
      const raster = rasterizeLogo(receiptLogo, is80 ? 288 : 192);
      if (raster) enc.raster(raster).line();
      continue;
    }

    const big = line.kind === 'banner' ? !!line.big : line.segments.some((seg) => seg.big);
    enc.lineSpacing(big ? BIG_LINE_DOTS : LINE_DOTS);

    if (line.kind === 'banner') {
      enc.bold(!!line.bold).size(1, line.big ? 2 : 1).line(line.text);
    } else {
      for (const seg of line.segments) {
        enc.bold(!!seg.bold).size(1, seg.big ? 2 : 1).text(seg.text);
      }
      enc.line();
    }
    // Kattalik satr OXIRIDA qaytariladi: printer satr balandligini qog'oz
    // surilganda o'lchaydi, shuning uchun reset qatordan oldin kelsa yirik
    // satr past qadam bilan surilib, keyingisiga tegib ketardi.
    enc.bold(false).size(1, 1);
  }

  enc.lineSpacing(null);
  enc.feed(3);
  enc.cut();
  return enc.encode();
}

function escapeHtml(str: string): string {
  return str.replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string
  ));
}

/**
 * Xuddi shu maketni brauzer chop etishi uchun HTML ga aylantiradi.
 *
 * Hujjat butunlay o'zicha yashaydi — sahifaning uslublariga tayanmaydi.
 * Ilgari chek iframe ga Tailwind klasslari bilan ko'chirilar, uslub fayli esa
 * `print()` chaqirilgunga qadar yuklanib ulgurmasdi: qog'ozga jadvalsiz,
 * chegarasiz "yalang'och" matn tushardi.
 */
export function renderReceiptHtml(
  order: any,
  cafeName: string,
  settings: PrinterSettings,
  locale: Locale = activeLocale(),
): string {
  const layout = buildReceiptLayout(order, cafeName, settings, locale);
  const t = translator(locale);
  const logoSrc = receiptLogoSrc || receiptLogo?.src || '';

  const body = layout.lines.map((line) => {
    if (line.kind === 'logo') {
      return logoSrc ? `<img class="logo" src="${escapeHtml(logoSrc)}" alt="">` : '';
    }
    if (line.kind === 'banner') {
      const inner = line.big ? `<span class="big">${escapeHtml(line.text)}</span>` : escapeHtml(line.text);
      const cls = ['banner', line.bold ? 'b' : '', line.big ? 'tall' : ''].filter(Boolean).join(' ');
      return `<div class="${cls}">${inner || '&nbsp;'}</div>`;
    }
    // Butun satr yirik bo'lsa, brauzerda u kattalashtirilmaydi. Termal
    // printerda ikkilantirish kerak, chunki Font A qog'ozda juda mayda; lazer
    // printer esa 12px ni ham tiniq bosadi va kattalashtirilgan chek A4 ga
    // sig'may, ikkinchi varaqqa oshib ketardi. Satrlar va ustunlar ikkalasida
    // bir xil — faqat yirik ko'rsatiladigan joyi boshqacha.
    const wholeRowBig = line.segments.every((seg) => seg.big);
    const span = (seg: ReceiptSegment) => {
      const cls = [seg.bold ? 'b' : '', seg.big && !wholeRowBig ? 'big' : ''].filter(Boolean).join(' ');
      return cls ? `<span class="${cls}">${escapeHtml(seg.text)}</span>` : escapeHtml(seg.text);
    };
    const tall = !wholeRowBig && line.segments.some((seg) => seg.big) ? ' class="tall"' : '';
    return `<div${tall}>${line.segments.map(span).join('') || '&nbsp;'}</div>`;
  }).join('\n');

  return `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><title>${escapeHtml(t('print.receiptTitle'))}</title><style>
  @page { size: auto; margin: 4mm; }
  html, body { margin: 0; padding: 0; background: #fff; color: #000; }
  .chek {
    width: ${layout.cols}ch;
    margin: 0 auto;
    /* Ustunlar bo'shliq bilan tekislangan — shrift albatta monoshirift. */
    font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
    font-size: 12px;
    /* Qog'ozdagi nuqta qadami emas, oddiy tipografik oraliq: termal chekdagi
       qadam A4 da chekni ikki varaqqa cho'zib yuborardi. */
    line-height: 1.5;
    white-space: pre;
  }
  .chek .logo { display: block; margin: 0 auto 4px; max-width: 55%; }
  .chek .banner { text-align: center; }
  .chek .b { font-weight: 700; }
  /* Printer harfni faqat BO'YIGA cho'zadi, eniga emas — shuning uchun bu
     yerda ham font-size emas, scaleY: ustunlar joyidan siljimaydi. */
  .chek .tall { line-height: 2.4; }
  .chek .big { display: inline-block; transform: scaleY(1.9); transform-origin: center; }
</style></head><body><div class="chek">
${body}
</div></body></html>`;
}
// Build ESC/POS Kitchen Slip
export function generateEscPosKitchenSlip(
  data: any,
  cafeName: string,
  settings: PrinterSettings,
  locale: Locale = activeLocale(),
): Uint8Array {
  const t = translator(locale);
  const enc = new EscPosEncoder();
  enc.init();

  // Sarlavha
  const sectionTitle = typeof data.sectionTitle === 'string' ? data.sectionTitle.trim() : '';
  enc.align('center').bold(true).line(`*** ${t('print.kitchenTitle')} ***`).bold(false);
  if (sectionTitle) {
    enc.lineSpacing(BIG_LINE_DOTS);
    enc.align('center').bold(true).size(2, 1).line(sectionTitle.toUpperCase());
    enc.size(1, 1).bold(false).lineSpacing(null);
  }
  if (cafeName) enc.align('center').line(cafeName);

  /*
   * Kunlik tartib raqami — oshpaz bilan ofitsiant shu raqam bilan gaplashadi,
   * shuning uchun u kvitansiyadagi eng yirik narsa.
   *
   * Raqamni SERVER beradi va u chekdagi raqam bilan bir xil: oshxonadagi
   * qog'oz, kassadagi ekran va mijozning cheki bitta narsani aytadi.
   *
   * Oflayn buyurtmada raqam hali yo'q — o'shanda buyurtma id sining oxiri
   * bosiladi, xuddi mijoz chekidagidek. Chiroyli emas, lekin oshpaz bilan
   * ofitsiant baribir bir xil narsani ko'rsatib gaplasha oladi; raqamsiz
   * qog'oz esa hech nima demaydi.
   */
  const slipNumber = Number(data.slipNumber) || 0;
  const slipRef = slipNumber > 0
    ? `No ${slipNumber}`
    : String(data.orderId || '').slice(-4).toUpperCase();
  if (slipRef) {
    enc.lineSpacing(BIG_LINE_DOTS);
    enc.align('center').bold(true).size(2, 2).line(slipRef);
    enc.size(1, 1).bold(false).lineSpacing(null);
  }

  // Stol raqami
  enc.divider(columnsFor(settings.paperWidth, 'A'));
  const rawTable = String(data.tableNumber || '').trim();
  const cleanTable = rawTable.replace(/^stol\s*:?\s*/i, '');
  enc.align('center').bold(true).line(`${t('print.tableUpper')}: ${cleanTable || t('print.hall')}`).bold(false);
  enc.divider(columnsFor(settings.paperWidth, 'A'));

  // Meta ma'lumotlar
  const timeStr = data.time || formatClock(data.timestamp ?? new Date());
  if (data.waiterName) enc.twoColumn(`${t('print.waiter')}:`, data.waiterName, settings.paperWidth);
  enc.twoColumn(`${t('print.time')}:`, timeStr, settings.paperWidth);

  enc.divider(columnsFor(settings.paperWidth, 'A'));
  enc.align('left').bold(true).line(t('print.orderItems')).bold(false);
  enc.divider(columnsFor(settings.paperWidth, 'A'));

  const items = normalizeItems(data.items);
  items.forEach((it: any, idx: number) => {
    const name = itemName(it, t('print.unnamed'));
    const qty = Number(it.quantity || 1);
    enc.bold(true).line(`${qty} x ${name}`).bold(false);
    if (isTakeaway(it)) enc.bold(true).line(`   >> ${t('print.takeaway')}`).bold(false);

    const note = itemNote(it);
    if (note) {
      enc.line(`   >> ${t('print.noteUpper')}: ${note}`);
    }
    // Asosiy chekdagi kabi: uzun nom o'ralib ketadi va izoh o'z satrini
    // oladi, ya'ni chiziqchasiz izoh qaysi taomniki ekani bilinmaydi —
    // oshxonada bu xato taom degani. Oxirgisidan keyin qo'yilmaydi:
    // ro'yxatni yopadigan chiziq quyida turibdi.
    if (idx < items.length - 1) enc.divider(columnsFor(settings.paperWidth, 'A'));
  });

  enc.divider(columnsFor(settings.paperWidth, 'A'));
  enc.feed(3);
  enc.cut();
  return enc.encode();
}

// Non-blocking browser print via iframe (doesn't freeze main UI)
/**
 * Chekni brauzer orqali chop etadi — termal printer ulanmagan bo'lsa.
 *
 * Hujjat `renderReceiptHtml` dan olinadi, ya'ni qog'ozdan aynan termal
 * chekdagi maket chiqadi. Sahifaning uslub fayllari ko'chirilmaydi: ular
 * iframe ichida asinxron yuklanadi va `print()` ko'pincha ulardan oldin
 * chaqirilib, qog'ozga uslubsiz matn tushardi.
 */
export function printReceiptViaBrowser(
  order: any,
  cafeName: string,
  settings: PrinterSettings = getPrinterSettings(),
): Promise<void> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') { resolve(); return; }

    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText = 'position:fixed;top:-10000px;left:-10000px;width:100mm;height:200mm;border:none;';
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) { try { document.body.removeChild(iframe); } catch {} resolve(); return; }

    doc.open();
    doc.write(renderReceiptHtml(order, cafeName, settings));
    doc.close();

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try { document.body.removeChild(iframe); } catch {}
      resolve();
    };

    const fallbackTimer = setTimeout(finish, 20000);
    iframe.contentWindow?.addEventListener('afterprint', () => {
      clearTimeout(fallbackTimer);
      finish();
    });

    // Logotip yuklanmasdan chop etilsa, chek boshida bo'sh joy qoladi. Sekin
    // tarmoqda kassir kutib qolmasligi uchun cheklov bor.
    const pending = Array.from(doc.querySelectorAll('img'))
      .filter((img) => !img.complete)
      .map((img) => new Promise<void>((res) => {
        img.addEventListener('load', () => res(), { once: true });
        img.addEventListener('error', () => res(), { once: true });
      }));

    Promise.race([
      Promise.all(pending),
      new Promise((res) => setTimeout(res, 1500)),
    ]).then(() => {
      try { iframe.contentWindow?.print(); } catch { finish(); }
    });
  });
}

function printViaBrowserNonBlocking(): Promise<void> {
  return new Promise((resolve) => {
    // React holatni shu tick da hali DOM ga yozmagan bo'lishi mumkin. Stol
    // yopilganda `setSelectedArchiveOrder` bilan chek shu zahoti chaqiriladi,
    // va nusxa o'sha paytda olinsa, qog'ozga eski (yoki bo'shatilgan) savat
    // tushadi. Ikki kadr kutish — React commit qilib bo'lgani kafolati.
    //
    // Taymer bilan poyga o'ynaladi, chunki requestAnimationFrame fonga
    // tushgan tabda umuman chaqirilmaydi: kassir boshqa oynaga o'tib ketsa,
    // chek chiqmay qolardi.
    const afterPaint = (fn: () => void) => {
      let fired = false;
      const once = () => {
        if (fired) return;
        fired = true;
        fn();
      };
      requestAnimationFrame(() => requestAnimationFrame(once));
      setTimeout(once, 300);
    };

    afterPaint(() => {
      const printArea = document.getElementById('thermal-print-area');
      if (!printArea) {
        window.print();
        resolve();
        return;
      }

      const iframe = document.createElement('iframe');
      iframe.style.cssText = 'position:fixed;top:-10000px;left:-10000px;width:80mm;height:auto;border:none;';
      document.body.appendChild(iframe);

      const doc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!doc) { window.print(); resolve(); return; }

      // Copy all styles
      const styles = document.querySelectorAll('style, link[rel="stylesheet"]');
      styles.forEach(s => doc.head.appendChild(s.cloneNode(true)));

      // Blokning O'ZI ko'chiriladi, ichidagisi emas. Chop etish uslubi
      //   body * { visibility: hidden }
      //   #thermal-print-area, #thermal-print-area * { visibility: visible }
      // degan juftlikka tayanadi. Ilgari bu yerda faqat innerHTML ko'chirilar,
      // ya'ni `#thermal-print-area` iframe ichida umuman bo'lmasdi — natijada
      // birinchi qoida hamma narsani yashirar, ikkinchisi hech nimaga
      // tushmasdi va printerdan oq qog'oz chiqardi.
      doc.body.appendChild(doc.importNode(printArea, true));
      doc.body.style.cssText = 'margin:0;padding:0;background:#fff;color:#000;';

      const cleanup = () => {
        try { document.body.removeChild(iframe); } catch {}
        resolve();
      };

      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        cleanup();
      };

      iframe.contentWindow?.addEventListener('afterprint', finish);
      const fallbackTimer = setTimeout(finish, 20000);
      iframe.contentWindow?.addEventListener('afterprint', () => clearTimeout(fallbackTimer));

      // Logotip yuklanmasdan chop etilsa, chek boshida bo'sh joy yoki yarim
      // rasm qoladi. Sekin tarmoqda kassir kutib qolmasligi uchun cheklov bor.
      const images = Array.from(doc.querySelectorAll('img'));
      const pending = images
        .filter((img) => !img.complete)
        .map((img) => new Promise<void>((res) => {
          img.addEventListener('load', () => res(), { once: true });
          img.addEventListener('error', () => res(), { once: true });
        }));

      Promise.race([
        Promise.all(pending),
        new Promise((res) => setTimeout(res, 1500)),
      ]).then(() => {
        try { iframe.contentWindow?.print(); } catch { finish(); }
      });
    });
  });
}

// Print Queue — prevents concurrent print collisions
class PrintQueue {
  private static queue: Array<() => Promise<void>> = [];
  private static processing = false;

  static async enqueue(job: () => Promise<void>) {
    this.queue.push(job);
    if (!this.processing) this.processNext();
  }

  private static async processNext() {
    this.processing = true;
    while (this.queue.length > 0) {
      const job = this.queue.shift()!;
      try { await job(); } catch (e) { console.error('Print job failed:', e); }
      await new Promise(r => setTimeout(r, 300));
    }
    this.processing = false;
  }
}

export interface SystemPrinter {
  name: string;
  systemName: string;
  isDefault: boolean;
}

let lastPrintError: string | null = null;

/** Desktop ilovada tizimda o'rnatilgan printerlar ro'yxati. */
export async function listSystemPrinters(): Promise<SystemPrinter[]> {
  if (!IS_DESKTOP_APP) return [];
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const rows = await invoke<Array<{ name: string; system_name: string; is_default: boolean }>>('list_printers');
    return rows.map((r) => ({ name: r.name, systemName: r.system_name, isDefault: r.is_default }));
  } catch (e) {
    console.warn('Printerlar ro\'yxatini olib bo\'lmadi:', e);
    return [];
  }
}

/**
 * ESC/POS baytlarini tizim navbatiga xom holda yuboradi.
 *
 * Bu desktop ilovadagi asosiy yo'l. `window.print()` dan farqi — hech qanday
 * dialog ochilmaydi: kassir stolni yopadi, chek chiqadi, tamom.
 *
 * `false` qaytsa chaqiruvchi eski usulga (brauzer chop etishiga) tushadi.
 */
async function sendToSystemPrinter(bytes: Uint8Array, printerName?: string): Promise<boolean> {
  if (!IS_DESKTOP_APP) {
    lastPrintError = 'Desktop ilova emas';
    return false;
  }
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('print_raw', {
      printer: printerName && printerName.trim() ? printerName.trim() : null,
      data: Array.from(bytes),
    });
    lastPrintError = null;
    return true;
  } catch (e) {
    // Sabab saqlanadi: jimgina brauzer chop etishiga tushib ketish "nega
    // termal printerdan HTML sahifa chiqdi?" degan savolni javobsiz
    // qoldirardi. Endi kassir ekranda sababini ko'radi.
    lastPrintError = String((e as any)?.message || e);
    console.warn('Tizim printeriga yuborib bo\'lmadi:', e);
    return false;
  }
}

/** Oxirgi muvaffaqiyatsiz to'g'ridan-to'g'ri chop etishning sababi. */
export function getLastPrintError(): string | null {
  return lastPrintError;
}

/**
 * Desktopda tizim printerini birinchi bo'lib sinaydi.
 *
 * Foydalanuvchi ataylab Bluetooth yoki Serial tanlagan bo'lsa aralashmaymiz —
 * qolgan hollarda (ya'ni standart `browser` rejimida ham) desktop ilova
 * dialogsiz chop etishi kerak.
 */
async function tryDesktopPrint(
  settings: PrinterSettings,
  bytes: Uint8Array,
  printerNameOverride?: string,
): Promise<boolean> {
  if (!IS_DESKTOP_APP) return false;
  if (settings.mode === 'bluetooth' || settings.mode === 'serial') {
    // Desktop kassada tizim printeri bor, lekin sozlamada Bluetooth yoki
    // Serial tanlangan — shuning uchun u chetlab o'tiladi. Sabab
    // YOZILADI: usiz bu shoxcha jimgina `false` qaytarar va kassir
    // "chek chiqmayapti" degan xabardan boshqa hech nima ko'rmasdi.
    lastPrintError = translate(activeLocale(), 'printer.modeSkipsSystem', { mode: settings.mode });
    return false;
  }
  const target = printerNameOverride !== undefined ? printerNameOverride : settings.systemPrinterName;
  return sendToSystemPrinter(bytes, target);
}

/**
 * Chekni to'g'ridan-to'g'ri printerga yuborishga urinadi.
 *
 * `false` qaytsa chaqiruvchi o'zining eski yo'liga (window.print) tushadi.
 * Qo'lda bosiladigan chop etish tugmalari shu orqali o'tadi: ilgari ular
 * ESC/POS yo'lini butunlay chetlab, brauzer chop etishini chaqirardi va
 * termal printerdan HTML sahifa bo'lib chiqardi.
 */
export async function printReceiptDirect(order: any, cafeName: string): Promise<boolean> {
  // Oldingi urinishning xatosi yangisiga qo'shilib ketmasin.
  lastPrintError = null;
  const settings = getPrinterSettings();
  const bytes = generateEscPosReceipt(order, cafeName, settings);
  if (await tryDesktopPrint(settings, bytes)) return true;
  if (settings.mode === 'bluetooth' || settings.mode === 'serial' || activeBluetoothCharacteristic || activeSerialPort) {
    try {
      return await sendRawToPrinter(bytes);
    } catch (e) {
      lastPrintError = String((e as any)?.message || e);
      return false;
    }
  }
  // Bu yergacha yetib kelish — termal printer umuman topilmagani. Sabab
  // yuqoridagi shoxchalardan biriga yozilgan bo'lishi mumkin; bo'lmasa
  // shu yerda yoziladi, chunki chaqiruvchi kassirga nimadir aytishi kerak.
  if (!lastPrintError) lastPrintError = translate(activeLocale(), 'printer.noThermal');
  return false;
}

/** Oshxona kvitansiyasi uchun xuddi shunday (ixtiyoriy aniq printer nomi bilan). */
export async function printKitchenSlipDirect(
  data: any,
  cafeName: string,
  targetPrinterName?: string,
): Promise<boolean> {
  const settings = getPrinterSettings();
  let bytes: Uint8Array;
  try {
    bytes = generateEscPosKitchenSlip(data, cafeName, settings);
  } catch (e) {
    // Kvitansiyani YIG'ISHDAGI xato ilgari chaqiruvchiga otilardi. Kassada
    // uni hech kim ushlamaydi, ya'ni kvitansiya uyasi bo'shamay qolardi —
    // va o'sha uya bo'shamaguncha KEYINGI QR buyurtmalar ham chop
    // etilmasdi. Bitta buzuq buyurtma butun oshxona oqimini to'xtatardi.
    lastPrintError = String((e as any)?.message || e);
    console.warn('Oshxona kvitansiyasini yig\'ib bo\'lmadi:', e);
    return false;
  }
  if (await tryDesktopPrint(settings, bytes, targetPrinterName)) return true;
  if (settings.mode === 'bluetooth' || settings.mode === 'serial' || activeBluetoothCharacteristic || activeSerialPort) {
    try {
      return await sendRawToPrinter(bytes);
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Oshxona kvitansiyasini kategoriya bo'limlari bo'yicha ajratib,
 * har bir bo'limni o'ziga biriktirilgan printerga chop etadi.
 *
 * Bo'limlar belgilanmagan kafeda bitta oddiy chek chiqadi (avvalgidek).
 */
export async function printKitchenSlipsRouted(
  data: any,
  cafeName: string,
  products: DBProduct[],
  categories: DBCategory[],
): Promise<boolean> {
  const settings = getPrinterSettings();
  const groups = splitItemsByKitchenSection(data?.items, products, categories);
  let allOk = true;
  for (const group of groups) {
    const printerName = resolvePrinterForSection(
      group.section,
      settings.sectionPrinters,
      settings.systemPrinterName,
    );
    const slipData = {
      ...data,
      items: group.items,
      sectionTitle: group.section || data?.sectionTitle || undefined,
    };
    const ok = await printKitchenSlipDirect(slipData, cafeName, printerName);
    if (!ok) allOk = false;
  }
  return allOk;
}

/** Bo'lim printerini tekshirish uchun qisqa oshxona sinov cheki. */
export async function printSectionTestSlip(
  sectionName: string,
  cafeName: string,
  targetPrinterName?: string,
): Promise<boolean> {
  lastPrintError = null;
  const sampleSlip = {
    tableNumber: '1',
    waiterName: 'Test',
    sectionTitle: sectionName,
    slipNumber: 1,
    items: [
      { name: `${sectionName} (Sinov)`, quantity: 1, price: 0, note: 'Printer tekshiruvi' },
    ],
  };
  return printKitchenSlipDirect(sampleSlip, cafeName, targetPrinterName);
}

// Print Receipt Execution (Direct or Universal Browser Print)
export async function executePrintReceipt(
  order: any,
  cafeName: string,
  /**
   * Termal printerga chiqmadi — sabab bilan.
   *
   * Bu yo'l stol yopilganda o'zi ishlaydi va hech kim javobini kutmaydi.
   * Ilgari xato faqat konsolga yozilardi: kassir tugmani bosar, qog'oz
   * chiqmas, ekranda esa hech nima ko'rinmasdi. Desktop kassada konsol
   * ham yo'q, ya'ni sabab hech qayerda qolmasdi.
   */
  onProblem?: (why: string) => void,
) {
  PrintQueue.enqueue(async () => {
    lastPrintError = null;
    const settings = getPrinterSettings();

    // Desktop: xom ESC/POS to'g'ridan-to'g'ri tizim navbatiga, dialogsiz.
    if (await tryDesktopPrint(settings, generateEscPosReceipt(order, cafeName, settings))) return;

    if (settings.mode === 'bluetooth' || settings.mode === 'serial' || activeBluetoothCharacteristic || activeSerialPort) {
      try {
        const bytes = generateEscPosReceipt(order, cafeName, settings);
        const ok = await sendRawToPrinter(bytes);
        if (ok) return;
      } catch (e) {
        lastPrintError = String((e as any)?.message || e);
        console.warn("Direct thermal print failed, falling back:", e);
      }
    }

    // Termal printerga chiqmadi. Desktop kassada bu deyarli har doim
    // nuqson: brauzer chop etishi u yerda dialog ochadi yoki umuman jimgina
    // hech nima qilmaydi, ya'ni qog'oz baribir chiqmaydi.
    if (IS_DESKTOP_APP) onProblem?.(lastPrintError || translate(activeLocale(), 'printer.noThermal'));

    // Termal printer yo'q — chek brauzer orqali qog'ozga tushadi.
    if (typeof window !== 'undefined') {
      await printReceiptViaBrowser(order, cafeName, settings);
    }
  });
}

// Print Kitchen Slip Execution
export async function executePrintKitchenSlip(data: any, cafeName: string) {
  PrintQueue.enqueue(async () => {
    const settings = getPrinterSettings();

    if (await tryDesktopPrint(settings, generateEscPosKitchenSlip(data, cafeName, settings))) return;

    if (settings.mode === 'bluetooth' || settings.mode === 'serial' || activeBluetoothCharacteristic || activeSerialPort) {
      try {
        const bytes = generateEscPosKitchenSlip(data, cafeName, settings);
        const ok = await sendRawToPrinter(bytes);
        if (ok) return;
      } catch (e) {
        console.warn("Direct kitchen slip print failed, falling back:", e);
      }
    }

    if (typeof window !== 'undefined') {
      await printViaBrowserNonBlocking();
    }
  });
}

// Print Test Receipt
export async function executePrintTest(
  cafeName: string,
  /** Termal printerga chiqmadi — sabab bilan. */
  onProblem?: (why: string) => void,
) {
  const testOrder = {
    id: 'test-123456',
    createdAt: new Date().toISOString(),
    tableNumber: '1',
    waiterName: 'Test',
    items: [
      { name: "Osh (Palov)", quantity: 2, price: 35000, total: 70000, note: "Qo'shimcha sarimsoq" },
      { name: "Choy (Ko'k)", quantity: 1, price: 5000, total: 5000 },
      { name: "Non", quantity: 2, price: 4000, total: 8000 },
    ],
    serviceFee: 8300,
    total: 91300,
    paymentMethod: 'cash',
  };

  await executePrintReceipt(testOrder, cafeName, onProblem);
}
