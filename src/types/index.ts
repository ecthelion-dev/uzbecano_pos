import type { PromoTerms } from '../lib/promo';

export interface ProductVariant {
  name: string;
  price: number;
  /**
   * Taomning asosiy narxi — bazadagi o'lcham EMAS.
   *
   * Kassa o'lchamlar ro'yxatining boshiga "Standart" degan variantni o'zi
   * qo'shadi, chunki kassir asosiy narxni ham tanlay olishi kerak. Lekin
   * bunday o'lcham bazada yo'q va uni serverga yuborsak, server uni rad
   * etadi ("bunday o'lcham mavjud emas") va butun buyurtma o'tmaydi.
   * Shuning uchun u shu bayroq bilan belgilanadi va yuborilmaydi.
   */
  isBase?: boolean;
}

export interface ProductAddon {
  name: string;
  price: number;
}

export interface DBProduct {
  id: string;
  name: string;
  category: string;
  price: number;
  image?: string;
  description?: string;
  isAvailable?: boolean;
  variants?: ProductVariant[];
  addons?: ProductAddon[];
  sizes?: any;
  recipe?: string;
  /** Skaner kodi: kassa kameradan yoki USB skanerdan o'qiganini shu bilan topadi. */
  barcode?: string;
}

export interface DBCategory {
  id: string;
  name: string;
  icon?: string;
  image?: string;
  cafeId?: string;
  /** Oshxona bo'limi / printer guruhi (masalan: "1-taom", "2-taom", "Bar"). */
  kitchenSection?: string | null;
}

export interface CartItem {
  /**
   * Savatdagi QATOR belgisi — taom belgisi emas.
   *
   * Bitta taomning ikki o'lchami savatda ikki qator bo'ladi, lekin
   * `product.id` ikkalasida bir xil. Miqdorni o'zgartirish va izoh yozish
   * ilgari o'sha `product.id` bo'yicha ishlardi, ya'ni "Katta" ning yoniga
   * bosilgan "+" ikkala qatorni ham oshirardi.
   */
  lineId: string;
  product: DBProduct;
  quantity: number;
  note?: string;
  selectedVariant?: ProductVariant;
  selectedAddons?: ProductAddon[];
  /**
   * Saboy — shu qator uyga olib ketiladi.
   *
   * Narxga tegmaydi: xizmat haqi butun chek bo'yicha hisoblanadi. Bu belgi
   * oshxona uchun — taom idishga solinadimi yoki tovoqda beriladimi.
   */
  takeaway?: boolean;
  /**
   * Oshxonaga yuborish navbati (podacha): 1 = hozir, 2 = 2-navbat (kutishda), 3 = 3-navbat.
   * Ko'rsatilmasa 1 deb qaraladi (eski kafelarda hech narsa o'zgarmaydi).
   */
  course?: 1 | 2 | 3;
}

export interface DBOrder {
  id: string;
  /**
   * Chekdagi kunlik tartib raqami — serverdan keladi.
   *
   * Oflayn yaratilgan buyurtmada u serverga yetguncha bo'lmaydi; o'shanda
   * chekka id ning oxiri bosiladi. Kassa bu raqamni o'zi hisoblamaydi:
   * ikkinchi kassa qo'shilgan kuni raqamlar takrorlanib ketardi.
   */
  dailyNumber?: number | null;
  /**
   * Buyurtma qayerdan kelgani: `'pos'` — kassa yoki panel, `'qr'` — mijoz
   * o'z telefonidan yuborgan.
   *
   * Ixtiyoriy: eski serverda bu maydon yo'q, o'shanda kassa hech narsa chop
   * etmaydi. Taxmin qilinmaydi — bilinmagan buyurtmani oshxonaga yubormagan
   * ma'qul, aks holda kassir tasdiqlagan har bir buyurtma ikki marta chiqadi.
   */
  source?: string;
  tableNumber: string;
  total: number;
  status: string;
  waiterName?: string;
  items?: any;
  subtotal?: number;
  serviceFee?: number;
  closedAt?: string;
  /** To'lovni qabul qilgan xodim — serverda qayd etiladi, klientda emas. */
  closedBy?: string;
  createdAt?: string;
  discountPercent?: number;
  discountAmount?: number;
  /** Serverdagi chegirma summasi. */
  discount?: number;
  /** Qo'llangan promo-kod shartlari — serverdan. Chegirma shundan hisoblanadi. */
  promo?: PromoTerms | null;
  paymentMethod?: 'naqd' | 'karta' | 'aralash' | 'qarz';
  cashAmount?: number;
  cardAmount?: number;
  debtCustomerName?: string | null;
  debtCustomerPhone?: string | null;
  debtDueDate?: string | null;
  debtNote?: string | null;
  debtPayments?: DebtPaymentEntry[];
  refunded?: boolean;
  refundReason?: string;
  refundedAt?: string;
  refundedBy?: string;
  debtCustomer?: DebtCustomerInfo | null;
}

export interface DebtPaymentEntry {
  id: string;
  amount: number;
  method: 'naqd' | 'karta';
  paidAt: string;
  paidBy?: string;
  note?: string;
}

export interface DebtCustomerInfo {
  name: string;
  phone?: string;
  amount: number;
  dueDate?: string;
  note?: string;
  createdAt?: string;
}

export interface DBWaiter {
  id: string;
  name: string;
  // Never persisted client-side — PIN is verified server-side only.
  pinCode?: string;
  role?: string;
}

export interface KitchenSlipData {
  /**
   * Kvitansiya qaysi buyurtmaga tegishli.
   *
   * Telefonda chop etib bo'lmaydi — kvitansiya chop etish navbatiga
   * yoziladi va navbat buyurtmaga havola bilan ishlaydi. Oflayn
   * yaratilgan buyurtmada id hali serverda yo'q, o'shanda navbatga
   * yozilmaydi ham.
   */
  orderId?: string;
  tableNumber: string;
  waiterName: string;
  items: any[];
  time: string;
  timestamp?: string;
  /** Kunlik tartib raqami — har kuni birdan boshlanadi. */
  slipNumber?: number;
  /** Oshxona bo'limi sarlavhasi (masalan: "1-taom", "2-taom", "Bar"). */
  sectionTitle?: string;
}

export interface DBReservation {
  id: string;
  tableNumber: string;
  customerName: string;
  customerPhone?: string | null;
  guestCount: number;
  reservedTime: string;
  notes?: string | null;
  status: 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';
  createdAt?: string;
  updatedAt?: string;
}

export interface CashTransaction {
  id: string;
  type: 'kirim' | 'chiqim';
  /** Turkum ro'yxati: src/lib/cashCategories.ts */
  category: string;
  amount: number;
  note: string;
  createdAt: string;
  createdBy: string;
}
