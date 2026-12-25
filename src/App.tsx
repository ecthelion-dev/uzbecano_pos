import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { ShoppingBag, Grid, ChevronUp, AlertCircle } from 'lucide-react';
import type { PeriodPrintData } from './components/ArchivePeriodPrintArea';
import { rememberCredential, verifyCachedPin, hasCachedCredentials } from './lib/offlineAuth';
import { nextQrSlip } from './lib/qrKitchenQueue';
import { newWaiterCalls, playCallChime } from './lib/waiterCallAlert';
import {
  enqueuePrintJob,
  fetchPrintJobs,
} from './lib/printQueue';
import { fetchPulse, resetPulse, clearPulseWatcher } from './lib/pulse';
import { splitTableRisk, type TillStatus } from './lib/splitRisk';
import {
  readCafeText,
  writeCafeText,
  readCafeJson,
  writeCafeJson,
  removeCafeKey,
  readGlobalText,
  writeGlobalText,
  purgeLegacyCafeKeys,
  clearOperationalData,
  checkStorageHealth,
} from './lib/storage';
import { readSession, writeSession, clearSession, purgeLegacySession, isTokenExpiringSoon } from './lib/session';
import { DBProduct, DBCategory, CartItem, DBOrder, DBWaiter, KitchenSlipData, ProductVariant } from './types';
import { API_BASE_URL, isActiveOrder, resolveActiveCafeId, DEFAULT_CAFE_ID, IS_DESKTOP_APP } from './constants';
import { fetchWithTimeout, REPORT_TIMEOUT_MS } from './lib/net';
import { mergeActiveOrders, mergeOrderHistory, needsHistorySync, unsyncedOrderIds } from './lib/orderMerge';
import { filterOrdersForPeriod } from './lib/reportPeriod';
import { failedActionToCartItems, tableNumberOfAction, type FailedAction } from './lib/failedActions';
import { useT } from './lib/i18n/LanguageProvider';
import { PinLoginScreen } from './components/PinLoginScreen';
import { ToastNotification } from './components/ToastNotification';
import { POSModals } from './components/POSModals';
import { POSMenuView } from './components/POSMenuView';
import { POSTablesView } from './components/POSTablesView';
import { POSHeader } from './components/POSHeader';
import { POSCartSidebar } from './components/POSCartSidebar';
import { FrozenCafeScreen } from './components/FrozenCafeScreen';
import { executePrintReceipt, getPrinterSettings, printReceiptDirect, printKitchenSlipsRouted, printReceiptViaBrowser, getLastPrintError, setReceiptLogo } from './lib/printer';
import { extractKitchenSections } from './lib/kitchenRouting';
import { defaultCourseForProduct, itemCourse, type CourseNumber } from './lib/courseDispatch';
import { applyCategoryOrder } from './lib/categoryOrder';
import { orderTotals, parsePromoTerms } from './lib/promo';
import { getDeviceId } from './lib/deviceId';
import { tableState } from './lib/floorPlan';
import { holdLinesToCart, parseHoldItems } from './lib/cartSync';
import { pollIntervalMs, shouldPollWhileHidden } from './lib/pollPolicy';
import { setInstallGuard } from './lib/autoUpdater';
import { resolveBarcodeScan } from './lib/barcodeLookup';
import { canManageProducts, newProductAdminUrl, openExternalUrl } from './lib/adminLinks';
import { BarcodeScannerModal } from './components/BarcodeScannerModal';
import { useBarcodeWedge } from './hooks/useBarcodeWedge';
import { isSafeToInstall } from './lib/updateTiming';
import { asCafeSettings, asCategoryArray, asProductArray } from './lib/apiShapes';
import { buildVariants } from './lib/productVariants';
import { formatClock } from './lib/timeFormat';
import { useTableCarts, useTableDraftPromos } from './hooks/useTableCarts';
import { useAdminPin } from './hooks/useAdminPin';
import { useReservations } from './hooks/useReservations';
import { usePrintQueueWorker } from './hooks/usePrintQueueWorker';
import { useKitchenDispatch } from './hooks/useKitchenDispatch';
import { useCheckout } from './hooks/useCheckout';
import { useArchiveOperations } from './hooks/useArchiveOperations';
import { useTableHolds } from './hooks/useTableHolds';
import { useTableMove } from './hooks/useTableMove';
import { usePromoCode } from './hooks/usePromoCode';
import { usePosShortcuts } from './hooks/usePosShortcuts';
import { useOfflineSync } from './hooks/useOfflineSync';
import { useCashDrawer } from './hooks/useCashDrawer';
import { newId } from './lib/uuid';
import { openPaymentAfterDispatch } from './lib/checkoutFlow';

// Kategoriya nomlarini solishtirish uchun yagona shakl: bosh/oxirgi bo'shliqlar
// olib tashlanadi, ichki bo'shliqlar bittaga keltiriladi va harflar kichiklashadi.
// Taqqoslash faqat to'liq tenglik bo'yicha bo'lishi kerak — aks holda "Coffee"
// va "Cold Coffee" kabi nomlar bir-birining ichiga kirib ketadi.
const normalizeCategoryName = (name?: string | null): string =>
  (name || '').trim().replace(/\s+/g, ' ').toLowerCase();

const mapDBProductModifiers = (prods: DBProduct[]): DBProduct[] => {
  return prods.map((p: any) => {
    // O'lchamlar ro'yxati lib/productVariants.ts da yig'iladi: u narxga
    // tegadi, ya'ni testsiz komponent ichida turishi mumkin emas.
    const variants = buildVariants(p);
    return {
      ...p,
      variants,
      addons: p.addons && p.addons.length > 0 ? p.addons : undefined
    };
  });
};

/**
 * "Barcha zonalar" filtri — ICHKI qiymat, ekrandagi yozuv emas.
 *
 * Zona nomlari bazadan keladi ("Bar", "Hovli", "Terassa") va tarjima
 * qilinmaydi, chunki ularni kafening o'zi qo'ygan. Filtrning o'zi esa
 * tarjima qilinadi: ko'rinadigan matn `t('table.allAreas')` dan olinadi,
 * bu qiymat hech qachon ekranga chiqmaydi.
 */
const ALL_AREAS = 'Barchasi';

export default function App() {
  const t = useT();
  const [activeTab, setActiveTab] = useState<'stollar' | 'menyu'>('stollar');
  const [selectedTable, setSelectedTable] = useState<string>('Stol 01');
  const [selectedCategoryName, setSelectedCategoryName] = useState<string | null>(null);

  const [categoriesData, setCategoriesData] = useState<DBCategory[]>([]);
  const [categoryOrder, setCategoryOrder] = useState<string[]>(() =>
    readCafeJson<string[]>(resolveActiveCafeId(), 'category_order', []),
  );
  const [products, setProducts] = useState<DBProduct[]>([]);
  const [orders, setOrders] = useState<DBOrder[]>([]);
  // The cafe's own floor plan. It used to be twenty names compiled into the
  // bundle, identical for every cafe, so a six-table teahouse showed twenty.
  const [tableDefs, setTableDefs] = useState<{ number: string; area: string }[]>([]);
  // null until the first poll lands, so a fresh start does not treat every
  // already-open ticket as newly departed.
  const seenActiveIdsRef = React.useRef<Set<string> | null>(null);
  const lastHistoryFetchRef = React.useRef<number>(0);
  // Mirrors `orders` so the poll can merge against the current list without
  // reading state that may have moved on since the request went out.
  const ordersRef = React.useRef<DBOrder[]>([]);
  /**
   * Yozilayotgan savatlar — diskda.
   *
   * Ilgari bular faqat xotirada edi va ilova yopilishi bilan yo'qolardi.
   * Avto-yangilanish o'rnatuvchisi ilovani so'ramasdan yopgani uchun bu
   * yo'qotilgan buyurtma degani bo'lardi: ofitsiant 12 ta taomni qaytadan
   * kiritishga majbur. Endi savat qayta ishga tushgandan keyin ham joyida
   * turadi, ya'ni ilovaning yopilishi buyurtmani o'chirmaydi.
   */
  const [tableCarts, setTableCarts] = useTableCarts();
  const [tableDraftPromos, setTableDraftPromos] = useTableDraftPromos();

  const [loading, setLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [apiError, setApiError] = useState<string | null>(null);
  const [isOfflineMode, setIsOfflineMode] = useState<boolean>(false);
  const [showReceiptPreview, setShowReceiptPreview] = useState<boolean>(false);
  const [showArchiveModal, setShowArchiveModal] = useState<boolean>(false);
  // Telefonda kvitansiya yon panel sifatida sig'maydi — pastdan chiquvchi panel.
  const [showMobileCart, setShowMobileCart] = useState<boolean>(false);
  // Telefonda qidiruv maydoni ikonka ortida turadi va bosilganda ochiladi.
  const [showMobileSearch, setShowMobileSearch] = useState<boolean>(false);
  // Davr hisoboti chop etilayotgan payt. Hisobot `window.print()` bilan
  // sahifadan chiqadi (`#thermal-print-area`), chek esa alohida hujjatda.
  const [periodPrint, setPeriodPrint] = useState<PeriodPrintData | null>(null);
  const [showShiftReport, setShowShiftReport] = useState<boolean>(false);
  // Turi `KitchenSlipData` — ilgari bu yerda uning qisqartirilgan nusxasi
  // yozilgandi va `timestamp` bilan `slipNumber` ko'rinmasdi, ya'ni raqamli
  // kvitansiya turni chetlab o'tib qo'yilardi.
  const [kitchenSlipData, setKitchenSlipData] = useState<KitchenSlipData | null>(null);
  const [archiveSearch, setArchiveSearch] = useState<string>('');
  const [selectedArchiveOrder, setSelectedArchiveOrder] = useState<any | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  /**
   * Diskka yozib bo'lmasa ko'rsatiladigan to'suvchi xato.
   *
   * "Muvaffaqiyatli yopildi" degan chekni ko'rgan kassir savdo saqlangan
   * deb o'ylaydi — aslida disk to'lgan yoki shaxsiy rejim bo'lsa, yozuv
   * hech qayerga tushmagan bo'ladi. Shu sababli chek va "yopildi" degan
   * xabar faqat yozuv muvaffaqiyatli bo'lgandagina chiqadi.
   */
  const [storageBlockingError, setStorageBlockingError] = useState<string | null>(null);
  /** Ishga tushishda diskka yozib-o'qib bo'lmasa — kassir savdo boshlashdan oldin ko'rishi kerak. */
  const [storageHealthWarning, setStorageHealthWarning] = useState(false);

  /*
   * Ishga tushishda bir marta: disk yozadimi-o'qiydimi. Birinchi savdogacha
   * ko'rinsin — keyin bilib qolish kech bo'ladi.
   *
   * Effekt `setStorageHealthWarning` e'lon qilinganidan KEYIN turadi: ilgari
   * u yuqorida edi, ya'ni o'zgaruvchi ishlatilishidan oldin o'qilardi.
   */
  useEffect(() => {
    if (!checkStorageHealth()) setStorageHealthWarning(true);
  }, []);

  const [showTableMoveModal, setShowTableMoveModal] = useState<boolean>(false);
  /**
   * Boshqa qurilmalarda buyurtma yig'ilayotgan stollar.
   *
   * Savat serverga chiqmaydi — u "Tasdiqlash" bosilgunga qadar shu
   * qurilmaning diskida turadi. Shuning uchun desktop kassada band ko'ringan
   * stol telefondagi ilovada bo'sh turardi va ikki kishi bitta stolga
   * buyurtma yozib yuborishi mumkin edi.
   */
  // Server aytgan desktop kassa holati (faqat telefonda ma'noli).
  const [tillStatus, setTillStatus] = useState<TillStatus>('none');
  const [tableHolds, setTableHolds] = useState<
    {
      tableNumber: string;
      holder: string;
      holderId?: string;
      deviceId: string;
      total?: number;
      items?: string;
    }[]
  >([]);
  /** Shu qurilmaning nomi — o'z belgisini boshqalarnikidan ajratish uchun. */
  const deviceId = useMemo(() => getDeviceId(), []);

  const [showUnsavedCartModal, setShowUnsavedCartModal] = useState<boolean>(false);
  const [selectedModifierProduct, setSelectedModifierProduct] = useState<DBProduct | null>(null);
  const [showBarcodeScanner, setShowBarcodeScanner] = useState(false);
  /** Skanerlangan, lekin menyuda topilmagan oxirgi kod (skaner oynasida ko'rsatiladi). */
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [showPaymentModal, setShowPaymentModal] = useState<boolean>(false);
  const {
    showAdminPinModal,
    setShowAdminPinModal,
    adminPinAction,
    setAdminPinAction,
    adminPinTitle,
    requestAdminPin,
  } = useAdminPin();

  /*
   * `waiters` ro'yxati ekranga chiqmaydi: ofitsiant tanlash QR menyuda.
   * Lekin javob kafening oflayn zaxirasiga yoziladi (`writeCafeJson`), ya'ni
   * so'rov kerak — shuning uchun faqat setter olinadi, qiymat olinmaydi.
   * Aks holda ishlatilmagan holat har yangilanishda ortiqcha render qilardi.
   */
  const [, setWaiters] = useState<DBWaiter[]>([]);
  const [currentWaiter, setCurrentWaiter] = useState<DBWaiter | null>(
    () => readSession(resolveActiveCafeId())?.waiter ?? null
  );
  // Session JWT issued by /api/auth/pin — required on every staff-authenticated
  // request (order create/update/list). Without it the backend's requireAuth
  // rejects the request with 401, which fetch does not treat as an error.
  const [authToken, setAuthToken] = useState<string | null>(
    () => readSession(resolveActiveCafeId())?.token ?? null
  );
  const authTokenRef = useRef<string | null>(readSession(resolveActiveCafeId())?.token ?? null);
  /*
   * Ref render paytida emas, effektda yangilanadi.
   *
   * Render paytida ref yozish React qoidalariga zid: render toza bo'lishi
   * kerak, ya'ni uni ikki marta chaqirish natijani o'zgartirmasligi shart.
   * Effekt commitdan keyin darhol ishlaydi, ya'ni `getAuthHeaders()` uni
   * baribir yangi qiymat bilan ko'radi.
   */
  useEffect(() => {
    authTokenRef.current = authToken;
  }, [authToken]);
  const [pinInput, setPinInput] = useState<string>('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [isCafeFrozen, setIsCafeFrozen] = useState<boolean>(() => {
    try {
      const cafeId = resolveActiveCafeId();
      return readCafeText(cafeId, 'is_frozen') === 'true';
    } catch {
      return false;
    }
  });
  const [connectedCafeName, setConnectedCafeName] = useState<string>(() => {
    const cafeId = resolveActiveCafeId();
    return readCafeText(cafeId, 'name') || cafeId;
  });
  const [connectedCafeLogo, setConnectedCafeLogo] = useState<string>(() => {
    const cafeId = resolveActiveCafeId();
    return readCafeText(cafeId, 'logo') || '';
  });
  const [connectedCafeAddress, setConnectedCafeAddress] = useState<string>(() => {
    const cafeId = resolveActiveCafeId();
    return readCafeText(cafeId, 'address') || '';
  });
  const [connectedCafePhone, setConnectedCafePhone] = useState<string>(() => {
    const cafeId = resolveActiveCafeId();
    return readCafeText(cafeId, 'phone') || '';
  });
  const [showPrinterModal, setShowPrinterModal] = useState<boolean>(false);
  const [serviceFeePercent, setServiceFeePercent] = useState<number>(() => {
    try {
      return Number(readGlobalText('serviceFeePercent') ?? 10);
    } catch {
      return 10;
    }
  });
  const [waiterCalls, setWaiterCalls] = useState<string[]>([]);
  /*
   * Oxirgi ko'rilgan chaqiruvlar — `state` emas, `ref`.
   *
   * Solishtirish so'rov ichida, o'sha zahoti kerak. `state` orqali qilinsa
   * `fetchWaiterCalls` unga bog'lanib qolardi va har chaqiruvda qayta
   * yaratilib, uni chaqiradigan intervalni ham qaytadan qurardi.
   */
  const waiterCallsRef = React.useRef<string[]>([]);

  const getActiveCafeId = useCallback(() => {
    const cafeId = resolveActiveCafeId();
    // URL orqali kelgan kafe eslab qolinadi, shunda kassa keyingi safar
    // parametrsiz ochilganda ham o'sha kafeda qoladi.
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('cafe') || params.get('cafeId')) {
        writeGlobalText('cafeId', cafeId);
      }
    }
    return cafeId;
  }, []);

  /*
   * Serverga yetib bormagan cheklarning id lari — zal ko'rinishi uchun.
   *
   * 2026-09-16: kassada uchta stol band, adminkada ikkita buyurtma edi.
   * Uchinchisining cheki navbatda turardi. Chek ataylab o'chirilmaydi
   * (`lib/orderMerge.ts`) — yuborilmagan pulni yo'qotish bo'lardi — lekin
   * ekranda uni oddiy band stoldan ajratib bo'lmasdi, va ikkita xodim
   * ikki xil ro'yxatga qarab bir-birini aybladi.
   *
   * Diskdan o'qiladi: navbatning yagona nusxasi o'sha yerda. Navbat
   * o'zgaradigan har bir joydan yangilanadi — yozuv qo'shilganda va
   * drenajdan keyin.
   */
  const [unsyncedIds, setUnsyncedIds] = useState<Set<string>>(() => new Set());

  const refreshUnsynced = useCallback(() => {
    const cafeId = getActiveCafeId();
    setUnsyncedIds(
      unsyncedOrderIds(
        readCafeJson<unknown>(cafeId, 'sync_queue', []),
        readCafeJson<unknown>(cafeId, 'sync_failed', []),
      ),
    );
  }, [getActiveCafeId]);

  // Staff-authenticated backend requests (orders create/update/list) require
  // this Bearer token, issued by /api/auth/pin on login.
  const getAuthHeaders = useCallback((approvalToken?: string, tokenOverride?: string | null): Record<string, string> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const effectiveToken = tokenOverride !== undefined ? tokenOverride : (authTokenRef.current ?? authToken);
    if (effectiveToken) headers['Authorization'] = `Bearer ${effectiveToken}`;
    // Rahbar tasdig'i talab qilinadigan amallar (masalan oshxonaga ketgan
    // taomni o'chirish) uchun ikkinchi dalil. Usiz server bu so'rovni
    // ofitsiantning o'z qaroridan ajrata olmaydi va rad etadi.
    if (approvalToken) headers['X-Approval-Token'] = approvalToken;
    return headers;
  }, [authToken]);

  const handleSelectTableRef = useRef<(tableNumber: string, ignoreReservation?: boolean) => void>(() => {});
  const {
    reservations,
    setReservations,
    showReservationModal,
    setShowReservationModal,
    showReservationDetailsModal,
    setShowReservationDetailsModal,
    selectedReservation,
    setSelectedReservation,
    reservationDefaultTable,
    setReservationDefaultTable,
    handleCreateReservation,
    handleCancelReservation,
    handleOpenReservedTable,
  } = useReservations({
    getActiveCafeId,
    getAuthHeaders,
    requestAdminPin,
    handleSelectTable: (tb, ignore) => handleSelectTableRef.current(tb, ignore),
    setToastMessage,
    t,
  });

  // Logs the operator out and sanitizes renderer state (cart, discount,
  // payment entry) so the next person at the terminal never sees the
  // previous operator's session or draft data. Called from the logout button —
  // leaving the till is now a deliberate act, not something a timer decides.
  const handleLogout = useCallback(() => {
    const cafeId = getActiveCafeId();
    clearSession(cafeId);
    /*
     * Barmoq izi ham tashlanadi.
     *
     * Iz "kassadagi ma'lumot shu holatga mos" degani. Chiqib qayta kirilsa
     * yoki kafe almashsa, kassadagi ro'yxat boshqacha bo'ladi — eski iz
     * bilan so'ralsa server 304 qaytarar va kassa BO'SH ro'yxat bilan
     * qolib ketardi.
     */
    resetPulse();
    authTokenRef.current = null;
    setCurrentWaiter(null);
    setAuthToken(null);
    setTableCarts({});
    setTableDraftPromos({});
  }, [getActiveCafeId]);

  // Sessiya muddati (server JWT 24 soat) tugaganda chaqiriladi.
  // Savat va qoralamalar tozalanmaydi (xodim kiritgan taomlar yo'qolmasin),
  // faqat token/sessiya tashlanadi va PIN oynasi ochiladi.
  const handleSessionExpired = useCallback(() => {
    const cafeId = getActiveCafeId();
    clearSession(cafeId);
    resetPulse();
    authTokenRef.current = null;
    setAuthToken(null);
    setCurrentWaiter(null);
    setToastMessage(t('toast.sessionExpired'));
    setTimeout(() => setToastMessage(null), 5000);
  }, [getActiveCafeId, t]);

  // Chek logotipini oldindan dekodlab qo'yamiz: chek yig'ilishi sinxron, ya'ni
  // chop etish payti rasm yuklashni kutib turolmaydi. Kafe logotipi bo'lmasa
  // INCOME belgisi ketadi — u ilova bilan birga keladi va har doim bor.
  useEffect(() => {
    void setReceiptLogo(connectedCafeLogo || '/receipt-logo.png');
  }, [connectedCafeLogo]);

  /*
   * Faolsizlik bo'yicha avtomatik chiqarish YO'Q — ataylab.
   *
   * Ilgari kassa 5 daqiqa tegilmasa xodimni o'zi chiqarib yuborardi. Kafe
   * ishida bu doim noto'g'ri paytga to'g'ri kelardi: ofitsiant zalga chiqib
   * kelguncha, oshpaz bilan gaplashguncha kassa yopilib, buyurtma o'rtasida
   * yana PIN so'ralardi. Xavfsizlik jihatidan ham u ko'ringanidek kuchli
   * emas edi — kassa zalda, o'zi yoqiq turadi va uni tark etgan odam
   * baribir 5 daqiqa ichida qaytib kelmaydi.
   *
   * Sessiya hali ham cheksiz emas, uni ikki narsa yopadi:
   *   - sessionStorage — ilova yopilishi bilan token o'chadi;
   *   - serverdagi token muddati (24 soat).
   * Xodim almashganda "Chiqish" tugmasi bosiladi, bu esa savat va chegirmani
   * ham tozalaydi.
   */

  // Ensure currentWaiter, cafe name, and active cafe match when URL param changes
  useEffect(() => {
    const cafeId = getActiveCafeId();
    // Yangilanishdan oldingi versiya diskda qoldirgan ochiq tokenni o'chiramiz.
    purgeLegacySession(cafeId);
    purgeLegacyCafeKeys();
    const frozenSaved = readCafeText(cafeId, 'is_frozen') === 'true';
    setIsCafeFrozen(frozenSaved);
    if (frozenSaved) {
      setCurrentWaiter(null);
      setAuthToken(null);
      clearSession(cafeId);
    } else {
      const session = readSession(cafeId);
      setCurrentWaiter(session?.waiter ?? null);
      setAuthToken(session?.token ?? null);
    }
    const savedName = readCafeText(cafeId, 'name');
    setConnectedCafeName(savedName || cafeId);
    const savedLogo = readCafeText(cafeId, 'logo');
    setConnectedCafeLogo(savedLogo || '');
  }, [getActiveCafeId]);

  // Faol kassada sessiya tokenini oldindan (8 soat qolganida) jimgina yangilash
  useEffect(() => {
    if (!authToken || !currentWaiter) return;

    let refreshing = false;
    const checkAndRefresh = async () => {
      if (refreshing) return;
      const current = authTokenRef.current;
      if (!current || !isTokenExpiringSoon(current, 8 * 3600)) return;

      refreshing = true;
      try {
        const res = await fetchWithTimeout(`${API_BASE_URL}/api/auth/refresh`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${current}`,
          },
        }, 8000);
        if (res.ok) {
          const data = await res.json();
          if (data?.success && data?.token) {
            setAuthToken(data.token);
            authTokenRef.current = data.token;
            writeSession(getActiveCafeId(), currentWaiter, data.token);
          }
        } else if (res.status === 401) {
          handleSessionExpired();
        }
      } catch {
        // Tarmoq bo'lmasa keyingi intervalda qayta tekshiradi
      } finally {
        refreshing = false;
      }
    };

    void checkAndRefresh();
    const interval = setInterval(() => { void checkAndRefresh(); }, 15 * 60 * 1000);
    return () => clearInterval(interval);
  }, [authToken, currentWaiter, getActiveCafeId, handleSessionExpired]);

  const sortOrders = useCallback((list: DBOrder[]) =>
    [...list].sort((a: any, b: any) =>
      new Date(b.closedAt || b.createdAt || 0).getTime() - new Date(a.closedAt || a.createdAt || 0).getTime()
    ), []);

  const persistOrders = useCallback((list: DBOrder[]) => {
    const cafeId = getActiveCafeId();
    writeCafeJson(cafeId, 'orders', list);
  }, [getActiveCafeId]);

  // The full 7-day window, which only the archive and shift report read. It is
  // the expensive call (up to 200 orders with their items), so it is kept off
  // the poll and pulled when something actually needs it.
  const fetchTableDefs = useCallback(async () => {
    const cafeId = getActiveCafeId();
    try {
      // `no-store` yo'q — sababi `lib/pulse.ts` da; server javobi keshlanmaydi.
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/tables?cafeId=${encodeURIComponent(cafeId)}`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error('tables fetch failed');
      const data = await res.json();
      if (!Array.isArray(data)) throw new Error('bad payload');
      const defs = data.map((t: any) => ({ number: String(t.name), area: String(t.area || 'Zonasiz') }));
      setTableDefs(defs);
      writeCafeJson(cafeId, 'tables', defs);
    } catch {
      // A till that loses the network keeps serving the floor it last knew;
      // only a till that has never synced has nothing to show.
      const cached = readCafeJson<any[] | null>(cafeId, 'tables', null);
      if (Array.isArray(cached)) setTableDefs(cached);
    }
  }, [getActiveCafeId, getAuthHeaders]);

  /**
   * Kelgan chaqiruvlarni holatga qo'yadi va yangisini eshittiradi.
   *
   * Alohida funksiya, chunki chaqiruvlar ikkita yo'ldan keladi: bitta
   * so'rovli `pulse` va eski `/api/waiter-calls`. Ovoz mantiqi ikkalasida
   * ham bir xil bo'lishi kerak.
   */
  const applyWaiterCalls = useCallback((data: any[]) => {
    const tables = data.map((c: any) => String(c.tableNumber));

    /*
     * Yangi chaqiruv eshitiladi.
     *
     * Ilgari chaqiruv faqat stol kartochkasidagi nuqta bo'lib ko'rinardi
     * va kassir ekranga qaramay turgan bo'lsa mehmon kutib o'tiraverardi.
     *
     * Ovoz faqat YANGISIDA: har so'rovda chalinsa, javobsiz chaqiruv
     * kassirni ilovaning ovozini butunlay o'chirishga majbur qilardi.
     */
    const fresh = newWaiterCalls(waiterCallsRef.current, tables);
    waiterCallsRef.current = tables;
    if (fresh.length > 0) {
      playCallChime();
      setToastMessage(
        fresh.length === 1
          ? t('toast.waiterCallOne', { table: fresh[0] })
          : t('toast.waiterCallMany', { n: fresh.length }),
      );
      window.setTimeout(() => setToastMessage(null), 6000);
    }

    setWaiterCalls(tables);
  }, [t]);

  const fetchWaiterCalls = useCallback(async () => {
    try {
      const cafeId = getActiveCafeId();
      if (!cafeId) return;
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/waiter-calls?cafeId=${encodeURIComponent(cafeId)}`, {
        cache: 'no-store',
        headers: getAuthHeaders(),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data)) applyWaiterCalls(data);
    } catch {}
  }, [getActiveCafeId, getAuthHeaders, applyWaiterCalls]);

  const fetchReservations = useCallback(async () => {
    try {
      const cafeId = getActiveCafeId();
      if (!cafeId) return;
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/reservations?cafeId=${encodeURIComponent(cafeId)}&status=all`, {
        cache: 'no-store',
        headers: getAuthHeaders(),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data)) setReservations(data);
    } catch {}
  }, [getActiveCafeId, getAuthHeaders]);

  const fetchOrderHistory = useCallback(async () => {
    try {
      const cafeId = getActiveCafeId();
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/orders?cafeId=${encodeURIComponent(cafeId)}`, { cache: 'no-store', headers: getAuthHeaders() });
      if (!res.ok) return;
      const data: DBOrder[] = await res.json();
      if (!Array.isArray(data)) return;
      lastHistoryFetchRef.current = Date.now();

      /*
       * Serverga yetib bormagan chek faqat shu kassada mavjud. U navbatda
       * kutayotgan ham, rad etilib `sync_failed`ga chiqib qolgan ham
       * bo'lishi mumkin — shuning uchun IKKALA ro'yxat ham o'qiladi.
       * Ilgari faqat navbatga qaralardi va rad etilgan chek ro'yxatdan
       * butunlay o'chib ketardi: pul olingan, chek bosilgan, yozuv yo'q.
       *
       * Birlashtirish qoidasining o'zi `lib/orderMerge.ts` da: u yerda
       * yopilgan chekni serverning eskirgan "faol" nusxasi bosib
       * ketmasligi ham qulflangan. Aynan shu qoida bu yerda yo'q edi, va
       * u smena hisoboti ochilgan payt ishga tushib, to'lovi navbatda
       * turgan chekni hisobotdan tushirib qoldirardi.
       */
      const unsyncedIds = unsyncedOrderIds(
        readCafeJson<unknown>(cafeId, 'sync_queue', []),
        readCafeJson<unknown>(cafeId, 'sync_failed', []),
      );

      const sorted = sortOrders(mergeOrderHistory(ordersRef.current, data, unsyncedIds));
      ordersRef.current = sorted;
      setOrders(sorted);
      persistOrders(sorted);
      setIsOfflineMode(false);
    } catch { }
  }, [getActiveCafeId, getAuthHeaders, sortOrders, persistOrders]);

  // Polled every few seconds, so it asks only for unserved orders — the set the
  // table grid and the open-ticket lookups care about. Served orders already in
  // state are left alone instead of being re-downloaded on every tick.
  /**
   * Serverdan kelgan ochiq cheklarni holatga qo'yadi.
   *
   * Alohida funksiya, chunki ochiq cheklar ikkita yo'ldan keladi: bitta
   * so'rovli `pulse` va eski `/api/orders?active=1`. Ikkalasi bir xil
   * qoidalar bo'yicha qo'llanishi shart — aks holda yo'llardan biri
   * arxivni yangilashni yoki oflayn belgisini o'tkazib yuborardi.
   */
  const applyActiveOrders = useCallback((data: DBOrder[]) => {
    const activeIds = new Set(data.map((o) => o.id));

    // Merged off a ref rather than inside a setState updater: updaters must
    // stay pure, and persisting needs the result synchronously.
    //
    // Qoidaning o'zi `lib/orderMerge.ts` da: yopilgan chekni serverning
    // eskirgan "faol" nusxasi qayta ochmaydi, va navbatdagi/rad etilgan
    // amali bor faol chekning taomlari serverning eski nusxasi bilan
    // bosib ketilmaydi.
    const cafeId = getActiveCafeId();
    const unsyncedIds = unsyncedOrderIds(
      readCafeJson<unknown>(cafeId, 'sync_queue', []),
      readCafeJson<unknown>(cafeId, 'sync_failed', []),
    );

    /*
     * Mahalliy ro'yxatda faol turgan, lekin serverning faol ro'yxatida yo'q
     * chek — yopilgan. Ikki yo'l bor:
     *
     *   1. Chek kuzatilayotganda yo'qolgan (boshqa kassada yopilgan).
     *   2. Ilova qayta yuklanganda diskdan o'qilgan eski nusxa hali faol
     *      deb turgan — `seenActiveIdsRef` esa bo'sh.
     *
     * Ikkinchisi sezilmasdan qolardi: `mergeActiveOrders` mahalliy faol
     * chekni saqlaydi (chunki faol javobda yopilganlar umuman yo'q), ya'ni
     * stol kassada BAND bo'lib qotib qolardi. Ikkalasida ham to'liq tarix
     * so'raladi.
     */
    const seen = seenActiveIdsRef.current;
    let departed = needsHistorySync(ordersRef.current, activeIds, unsyncedIds);
    if (!departed && seen) seen.forEach((id) => { if (!activeIds.has(id)) departed = true; });
    seenActiveIdsRef.current = activeIds;

    const merged = sortOrders(mergeActiveOrders(ordersRef.current, data, unsyncedIds));
    ordersRef.current = merged;
    setOrders(merged);
    persistOrders(merged);
    setIsOfflineMode(false);

    if (departed) fetchOrderHistory();
  }, [getActiveCafeId, sortOrders, persistOrders, fetchOrderHistory]);

  const fetchOrders = useCallback(async () => {
    try {
      const cafeId = getActiveCafeId();
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/orders?cafeId=${encodeURIComponent(cafeId)}&active=1`, { cache: 'no-store', headers: getAuthHeaders() });
      if (res.status === 401) {
        handleSessionExpired();
        return;
      }
      if (!res.ok) return;
      const data: DBOrder[] = await res.json();
      if (!Array.isArray(data)) return;
      applyActiveOrders(data);
    } catch { }
  }, [getActiveCafeId, getAuthHeaders, applyActiveOrders, handleSessionExpired]);

  // Fetch static data once (products, categories, waiters, settings)
  /**
   * Serverdan kelgan sozlamalarga qarab kafe muzlatilgan-muzlatilmaganini
   * qo'llaydi.
   *
   * Ilgari bu hisob faqat `fetchData` ichida edi — ya'ni ilova ishga
   * tushganda va kirishdan keyin. Daqiqalik yangilanish sozlamalarni olardi,
   * lekin holatga qaramasdi, shuning uchun ochiq turgan kassa to'lov muddati
   * tugagach ham smena oxirigacha ishlayverardi.
   */
  const applyCafeStatus = useCallback((setts: any, cafeId: string): boolean => {
    const rawEnd = setts?.subscriptionEnd ? new Date(setts.subscriptionEnd) : null;
    const subEnd = rawEnd && !isNaN(rawEnd.getTime()) ? rawEnd : null;

    // Sana keshga yoziladi: aloqa uzilgan paytda muddatni faqat shundan
    // bilib olamiz (pastdagi oflayn kirish shuni o'qiydi).
    if (subEnd) {
      writeCafeText(cafeId, 'sub_end', subEnd.toISOString());
    }

    const frozen = setts?.status === 'frozen'
      || setts?.status === 'expired'
      || (subEnd !== null && subEnd.getTime() < Date.now());

    setIsCafeFrozen(frozen);
    if (frozen) {
      writeCafeText(cafeId, 'is_frozen', 'true');
      setCurrentWaiter(null);
      setAuthToken(null);
      clearSession(cafeId);
    } else {
      removeCafeKey(cafeId, 'is_frozen');
    }
    return frozen;
  }, []);

  /**
   * Server buyurtmani "muzlatilgan" deb rad etgan bo'lsa, kassani darhol shu
   * holatga o'tkazadi.
   *
   * Busiz rad etilgan buyurtma oflayn navbatga tushib ketardi: kassir hech
   * qanday xato ko'rmasdan ishlashda davom etar, chek esa hech qachon
   * serverga yozilmasdi.
   */
  const applyFrozenFromResponse = useCallback(async (res: Response, cafeId: string): Promise<boolean> => {
    if (res.ok || res.status !== 402) return false;
    try {
      const body = await res.clone().json();
      if (!body?.isFrozen) return false;
    } catch {
      return false;
    }
    writeCafeText(cafeId, 'is_frozen', 'true');
    setIsCafeFrozen(true);
    setCurrentWaiter(null);
    setAuthToken(null);
    clearSession(cafeId);
    return true;
  }, []);

  const fetchData = useCallback(async (): Promise<boolean> => {
    setLoading(true);
    setApiError(null);
    let ok = false;

    const cafeId = getActiveCafeId();

    // Load static data from the per-cafe records
    const localCats = readCafeText(cafeId, 'categories');
    const localProds = readCafeText(cafeId, 'products');
    const localWaiters = readCafeText(cafeId, 'waiters');
    const localOrds = readCafeText(cafeId, 'orders');
    const localCafeName = readCafeText(cafeId, 'name');
    if (localCafeName) setConnectedCafeName(localCafeName);

    if (localProds) {
      try {
        // Diskdagi nusxa ham tekshiriladi: u ham buzilgan bo'lishi mumkin
        // (yarim yozilgan, eski format). Tekshiruvsiz `product.price`
        // `undefined` bo'lib chekka tushardi.
        const localProducts = asProductArray(JSON.parse(localProds));
        if (localProducts && localProducts.length > 0) setProducts(mapDBProductModifiers(localProducts));
      } catch { }
    }
    if (localCats) {
      try {
        const localCategories = asCategoryArray(JSON.parse(localCats));
        if (localCategories && localCategories.length > 0) setCategoriesData(localCategories);
      } catch { }
    }
    if (localWaiters) {
      try {
        const w = JSON.parse(localWaiters);
        if (w.length > 0) setWaiters(w);
      } catch { }
    }
    if (localOrds) {
      try {
        const parsedOrders = JSON.parse(localOrds);
        /*
         * Ref DARHOL to'ldiriladi, faqat state emas.
         *
         * Quyida `fetchOrders`/`fetchOrderHistory` parallel ketadi va
         * birlashtirishni `ordersRef` orqali qiladi. Ref bo'sh qolsa,
         * diskdagi "yopilgan" (served) nusxa himoyasiz qoladi va serverning
         * eskirgan "faol" nusxasi ustidan yoziladi: kassir pulni olib stolni
         * yopgan, to'lov PATCH'i esa hali yetib bormagan bo'lsa, internet
         * o'chib yonganda qayta yuklangan kassa o'sha stolni yana BAND qilib
         * ko'rsatardi va u hech qachon o'zi ochilmasdi.
         */
        ordersRef.current = Array.isArray(parsedOrders) ? parsedOrders : [];
        setOrders(ordersRef.current);
      } catch { }
    }

    try {
      const now = Date.now();
      const [prodRes, catRes, waitRes, settRes] = await Promise.all([
        fetch(`${API_BASE_URL}/api/products?cafeId=${encodeURIComponent(cafeId)}&_t=${now}`, { cache: 'no-store' }).catch(() => null),
        fetch(`${API_BASE_URL}/api/categories?cafeId=${encodeURIComponent(cafeId)}&_t=${now}`, { cache: 'no-store' }).catch(() => null),
        fetch(`${API_BASE_URL}/api/waiters?cafeId=${encodeURIComponent(cafeId)}&_t=${now}`, { cache: 'no-store' }).catch(() => null),
        fetch(`${API_BASE_URL}/api/settings?cafeId=${encodeURIComponent(cafeId)}&_t=${now}`, { cache: 'no-store' }).catch(() => null),
      ]);

      if (prodRes && prodRes.ok) {
        const rawProds = asProductArray(await prodRes.json());
        // `null` — javob ro'yxat emas: eski menyu qoladi, bo'sh ekran
        // ko'rsatishdan yaxshiroq.
        if (rawProds) {
          setProducts(mapDBProductModifiers(rawProds));
          writeCafeJson(cafeId, 'products', rawProds);
        }
      }
      if (catRes && catRes.ok) {
        const cats = asCategoryArray(await catRes.json());
        if (cats) {
          setCategoriesData(cats);
          writeCafeJson(cafeId, 'categories', cats);
        }
      }
      if (waitRes && waitRes.ok) {
        const ws = await waitRes.json();
        if (Array.isArray(ws)) {
          setWaiters(ws);
          writeCafeJson(cafeId, 'waiters', ws);
        }
      }
      if (settRes && settRes.ok) {
        const setts = asCafeSettings(await settRes.json()) ?? {};
        if (setts?.serviceFeePercent !== undefined) {
          setServiceFeePercent(setts.serviceFeePercent);
          writeGlobalText('serviceFeePercent', String(setts.serviceFeePercent));
        }
        if (setts?.name) {
          setConnectedCafeName(setts.name);
          writeCafeText(cafeId, 'name', setts.name);
        }
        if (setts?.logo !== undefined) {
          setConnectedCafeLogo(setts.logo || '');
          writeCafeText(cafeId, 'logo', setts.logo || '');
        }
        if (setts.address !== undefined) {
          setConnectedCafeAddress(setts.address || '');
          writeCafeText(cafeId, 'address', setts.address || '');
        }
        if (setts.phone !== undefined) {
          setConnectedCafePhone(setts.phone || '');
          writeCafeText(cafeId, 'phone', setts.phone || '');
        }

        applyCafeStatus(setts, cafeId);
      }

      // Startup is the one point where both are needed: the archive and shift
      // report must have the 7-day window before the operator can open them.
      await Promise.all([fetchOrders(), fetchOrderHistory(), fetchTableDefs(), fetchWaiterCalls(), fetchReservations()]);
      setIsOfflineMode(false);
      ok = true;
    } catch (err: any) {
      setApiError(`Ulanishda xatolik: ${err?.message || err}`);
      setIsOfflineMode(true);
      // Offline with nothing cached means we genuinely do not know this cafe's
      // menu. Showing a built-in demo menu here let a cashier ring up dishes
      // the kitchen does not make, at prices nobody set.
      if (!localProds) setProducts([]);
      if (!localCats) setCategoriesData([]);
      if (!localWaiters) setWaiters([]);
    } finally {
      setLoading(false);
    }

    return ok;
  }, [getActiveCafeId, fetchOrders, fetchOrderHistory, fetchTableDefs, fetchWaiterCalls, fetchReservations, applyCafeStatus]);

  /**
   * Yangilash tugmasi. Avval bu faqat `fetchOrders` ni chaqirardi: u `loading`
   * ga tegmaydi, xatolikni yutib yuboradi va menyuni ham, arxivni ham
   * yangilamaydi — ya'ni tugma bosilganda ekranda mutlaqo hech nima
   * o'zgarmasdi. `fetchData` esa hammasini qayta oladi va natijani ko'rsatadi.
   */
  const handleManualRefresh = useCallback(async () => {
    const ok = await fetchData();
    if (ok) {
      setToastMessage("Ma'lumotlar yangilandi");
      setTimeout(() => setToastMessage(null), 2000);
    }
  }, [fetchData]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  /**
   * Re-reads the menu and the floor plan.
   *
   * Orders were the only thing being polled, so a dish added, repriced or
   * hidden in the admin panel appeared in the QR menu at once — the guest's
   * page loads it fresh on every scan — while the till kept serving whatever
   * it had read at startup. The two screens then disagreed until somebody
   * restarted the app, which is not something a cashier thinks to do.
   *
   * Unlike fetchData this leaves `loading` alone: it runs unattended, and
   * flashing the whole screen every minute would be worse than a stale menu.
   */
  const refreshMenuData = useCallback(async () => {
    const cafeId = getActiveCafeId();
    try {
      const now = Date.now();
      const [prodRes, catRes, settRes] = await Promise.all([
        fetch(`${API_BASE_URL}/api/products?cafeId=${encodeURIComponent(cafeId)}&_t=${now}`, { cache: 'no-store' }).catch(() => null),
        fetch(`${API_BASE_URL}/api/categories?cafeId=${encodeURIComponent(cafeId)}&_t=${now}`, { cache: 'no-store' }).catch(() => null),
        fetch(`${API_BASE_URL}/api/settings?cafeId=${encodeURIComponent(cafeId)}&_t=${now}`, { cache: 'no-store' }).catch(() => null),
      ]);

      if (prodRes && prodRes.ok) {
        const rawProds = asProductArray(await prodRes.json());
        if (rawProds) {
          setProducts(mapDBProductModifiers(rawProds));
          writeCafeJson(cafeId, 'products', rawProds);
        }
      }
      if (catRes && catRes.ok) {
        const cats = asCategoryArray(await catRes.json());
        if (cats) {
          setCategoriesData(cats);
          writeCafeJson(cafeId, 'categories', cats);
        }
      }
      if (settRes && settRes.ok) {
        const setts = asCafeSettings(await settRes.json()) ?? {};
        if (setts?.serviceFeePercent !== undefined) {
          setServiceFeePercent(setts.serviceFeePercent);
          writeGlobalText('serviceFeePercent', String(setts.serviceFeePercent));
        }
        // Muddat shu yerda ham tekshiriladi — kassa ochiq turganda uni
        // to'xtatadigan yagona nuqta shu.
        if (applyCafeStatus(setts, cafeId)) return;
      }
    } catch { }

    fetchTableDefs();
  }, [getActiveCafeId, fetchTableDefs, applyCafeStatus]);

  // A menu changes far less often than a ticket does, so once a minute is
  // plenty; coming back to the window checks immediately, which covers the
  // cashier who was told over the phone that a dish just went off the menu.
  useEffect(() => {
    if (!currentWaiter) return;
    const MENU_REFRESH_MS = 60_000;
    const tick = () => {
      if (document.visibilityState === 'visible') refreshMenuData();
    };
    const interval = setInterval(tick, MENU_REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [currentWaiter, refreshMenuData]);

  // The archive and the shift report are the only screens that read served
  // orders, so that is when the heavy list is worth refreshing. Once a minute
  // is enough; the poll keeps unserved tickets current on top of it.
  const HISTORY_STALE_MS = 60_000;
  useEffect(() => {
    if (!showArchiveModal && !showShiftReport) return;
    if (Date.now() - lastHistoryFetchRef.current < HISTORY_STALE_MS) return;
    fetchOrderHistory();
  }, [showArchiveModal, showShiftReport, fetchOrderHistory]);

  // Offline sync queue: each entry is either a full order CREATE or a PATCH
  // against an existing order (status change, payment finalization, item
  // removal, table move, refund). Entries are replayed strictly in the order
  // they were queued, so a PATCH for an order always retries after that same
  // order's CREATE — required since the order only exists server-side once
  // its CREATE has synced. This only works because the order id is generated
  // client-side (newId()) and the backend now honors it as the
  // real primary key (see POST /api/orders), so a PATCH's target id is valid
  // whether the order synced immediately or was queued.
  /*
   * `queuedAt` — yozuv navbatga qachon tushgani. Usiz "necha vaqtdan beri
   * kutyapti" degan savolga javob yo'q, ya'ni tiqilib qolgan navbatni
   * sekin ishlayotganidan ajratib bo'lmaydi.
   */
  /*
   * `qid` — yozuvning o'z nomi. Navbatni butunlay almashtirmasdan, faqat
   * ishlangan yozuvni olib tashlash uchun kerak (pastdagi drenajga qarang).
   * Ixtiyoriy, chunki eski versiyalardan qolgan yozuvlar nomsiz keladi —
   * ularga nom `readSyncQueue` da qo'yiladi.
   */
  const {
    readSyncQueue,
    queueOrderForSync,
    queuePatchForSync,
    queueMergeForSync,
    queueCashForSync,
    sendAppendItems,
    syncOfflineOrders,
    flushNow,
    retryFailedSync,
    shiftBacklog,
  } = useOfflineSync({
    getActiveCafeId,
    authToken,
    authTokenRef,
    getAuthHeaders,
    isOfflineMode,
    applyFrozenFromResponse,
    refreshUnsynced,
    handleSessionExpired,
    fetchOrders,
    setToastMessage,
    showShiftReport,
    t,
  });

  useEffect(() => {
    const handleRestoreFailed = (e: Event) => {
      const customEvent = e as CustomEvent<FailedAction>;
      const item = customEvent.detail;
      if (!item) return;

      const restoredCartItems = failedActionToCartItems(item, products);
      if (restoredCartItems.length === 0) return;

      const targetTable = tableNumberOfAction(item) || selectedTable || '1';

      setTableCarts((prev) => ({
        ...prev,
        [targetTable]: [...(prev[targetTable] || []), ...restoredCartItems],
      }));
      setSelectedTable(targetTable);
      setActiveTab('menyu');
      setToastMessage(t('net.restoredToCartToast', { table: targetTable }));
      setTimeout(() => setToastMessage(null), 4000);
    };

    window.addEventListener('restore-failed-action', handleRestoreFailed);
    return () => window.removeEventListener('restore-failed-action', handleRestoreFailed);
  }, [products, selectedTable, t]);

  /**
   * Buyurtmalar va chaqiruvlarni fonda yangilab turadi.
   *
   * Ilgari bu har 4 soniyada, kassa nima holatda bo'lishidan qat'i nazar
   * ishlardi — bo'sh zalda ham. Bitta kassa uchun bu ko'p emas, lekin har bir
   * so'rov bazaga boradi va kassalar soni oshgan sari server shu ritmda
   * yuklanadi. Endi ritm ishga qarab tanlanadi: zalda faol buyurtma yoki javob
   * kutayotgan chaqiruv bo'lsa tez, bo'lmasa sekin.
   */
  const hasLiveWork = orders.some(o => o.status !== 'served') || waiterCalls.length > 0;

  /*
   * Yangilanish kassa band paytida o'rnatilmasin: o'rnatuvchi ilovani yopib
   * qayta ochadi va kassir PIN ni qayta kiritadi. Qoidaning o'zi
   * `lib/updateTiming.ts` da.
   *
   * To'siq App tushganda ham olib tashlanadi (effekt tozalanishi), aks holda
   * render qulagan kassa "band" deb turib yangilana olmay qolardi.
   */
  useEffect(() => {
    return setInstallGuard(() => {
      const queue = readCafeJson<unknown>(getActiveCafeId(), 'sync_queue', []);
      return isSafeToInstall({
        isLoggedIn: currentWaiter !== null,
        hasLiveWork,
        hasQueuedActions: Array.isArray(queue) && queue.length > 0,
      });
    });
  }, [currentWaiter, hasLiveWork, getActiveCafeId]);

  /**
   * Chop etish navbatini bo'shatadi — faqat printer ulangan desktop kassada.
   *
   * Telefondagi ofitsiant chekni o'z qurilmasida bosa olmaydi va navbatga
   * yozadi. Shu yerda o'sha navbat o'qiladi va qog'oz kassadan chiqadi.
   *
   * Brauzerda ishlayotgan kassa buni QILMAYDI: u ham printerga tega olmaydi,
   * ya'ni topshiriqni olib, bosa olmay, navbatdan chiqarib tashlagan bo'lardi
   * — chek esa hech qayerda chiqmasdi.
   */
  const handledKitchenSlipRef = useRef<unknown>(null);
  const { drainPrintJobs } = usePrintQueueWorker({
    connectedCafeName,
    products,
    categories: categoriesData,
    getAuthHeaders,
    setToastMessage,
    t,
  });

  useEffect(() => {
    if (!currentWaiter) return;

    /*
     * Bitta so'rov: ochiq cheklar, chaqiruvlar va chop etish navbati birga.
     *
     * Ilgari ular uchta alohida so'rov edi va har 5 soniyada uchalasi ham
     * ketardi — hech narsa o'zgarmagan bo'lsa ham. Yuk zaldagi ishga emas,
     * ulangan qurilmalar soniga bog'liq edi.
     *
     * Server javobga barmoq izi qo'shadi; hech nima o'zgarmagan bo'lsa 304
     * qaytadi va bu yerda ishlanadigan narsa qolmaydi.
     */
    const poll = async () => {
      const visible = document.visibilityState === 'visible';
      /*
       * Qoidalar `lib/pollPolicy.ts` da — u yerda test bilan qulflangan.
       * Oyna ko'rinmaganda odatda hech narsa so'ralmaydi, ikki istisno bor:
       * QR buyurtma (uni mehmon kiritadi) va desktop kassa (telefondan
       * so'ralgan chek shu yerda bosiladi).
       */
      if (!visible && !shouldPollWhileHidden({ isDesktopApp: IS_DESKTOP_APP, watchingQr: getPrinterSettings().autoPrintQrKitchenSlip })) return;

      const result = await fetchPulse(getAuthHeaders(), IS_DESKTOP_APP, getActiveCafeId());
      if (result.kind === 'same') return;
      if (result.kind === 'unauthorized') {
        handleSessionExpired();
        return;
      }

      if (result.kind === 'unsupported') {
        // Server hali eski. Eski yo'l joyida turibdi, shuning uchun kassa
        // yangilanish paytida ma'lumotsiz qolmaydi.
        fetchOrders();
        if (visible) {
          fetchWaiterCalls();
          fetchReservations();
        }
        if (IS_DESKTOP_APP) void drainPrintJobs(await fetchPrintJobs(getAuthHeaders()));
        return;
      }
      if (result.kind === 'failed') return;

      applyActiveOrders(result.data.orders as DBOrder[]);
      setTableHolds(result.data.tableHolds);
      setTillStatus(result.data.till);
      if (result.data.reservations) setReservations(result.data.reservations);
      // Chaqiruv ovozi ekran oldida turgan odam uchun — yig'ilgan oynada
      // chalinsa, u shunchaki e'tiborsiz qoladi.
      if (visible) applyWaiterCalls(result.data.waiterCalls);
      if (result.data.printJobs.length > 0) void drainPrintJobs(result.data.printJobs);
    };

    const watchingQr = getPrinterSettings().autoPrintQrKitchenSlip;
    /*
     * Ritm ham `pollPolicy` da: bo'sh zalda sekin, ish bo'lganda tez. Desktop
     * kassa ritmini sekinlashtirmaydi (chek kutib turmasin).
     */
    const interval = setInterval(
      () => { void poll(); },
      pollIntervalMs({ isDesktopApp: IS_DESKTOP_APP, hasLiveWork, watchingQr }),
    );
    // Tabga qaytilganda kutmasdan darhol yangilanadi — shuning uchun sekin
    // ritm ekranga qarab turgan kassirga sezilmaydi.
    const onVisibility = () => { void poll(); };
    // Desktop kassa normal yopilganda watcher belgisini tozalaydi — aks
    // holda telefonlarda yolg'on "kassa uzilgan" banneri qolib ketadi.
    const onPageHide = () => {
      if (IS_DESKTOP_APP) void clearPulseWatcher(getAuthHeaders());
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [currentWaiter, fetchOrders, fetchWaiterCalls, fetchReservations, hasLiveWork, getAuthHeaders,
      applyActiveOrders, applyWaiterCalls, drainPrintJobs, handleSessionExpired]);

  /*
   * Stollarning "kimdir yig'yapti" belgilarini yozish va boshqa
   * qurilmaning belgisini qabul qilish — `hooks/useTableHolds.ts` da.
   *
   * Ilgari ikkalasi ham shu faylda, turli joyda ~90 qator bo'lib yotardi.
   */
  useTableHolds({
    deviceId,
    tableCarts,
    setTableCarts,
    tableHolds,
    currentWaiter,
    isOfflineMode,
    serviceFeePercent,
    getAuthHeaders,
  });

  // Kassa xarajatlari oynasi: rahbar PIN kodi bilan ochiladi (hooks/useCashDrawer.ts).
  const cashDrawer = useCashDrawer({
    getActiveCafeId,
    getAuthHeaders,
    requestAdminPin,
    isOfflineMode,
    currentWaiterName: currentWaiter?.name || '',
    queueCashForSync,
    flushNow,
    onSaved: () => {
      setToastMessage(t('drawer.savedExpense'));
      window.setTimeout(() => setToastMessage(null), 2500);
    },
  });

  // Global Keyboard Shortcuts (F1: Stollar, F2: Menyu, F3: Arxiv, F4: Z-Hisobot, F5: Xarajatlar, ESC: Close)
  // Mantiq `hooks/usePosShortcuts.ts` da: u yerda test bilan qulflangan.
  usePosShortcuts({
    onTables: () => setActiveTab('stollar'),
    onMenu: () => setActiveTab('menyu'),
    toggleArchive: () => setShowArchiveModal(prev => !prev),
    toggleShiftReport: () => setShowShiftReport(prev => !prev),
    toggleCashDrawer: cashDrawer.toggle,
    onEscape: () => {
      setShowMobileCart(false);
      setShowMobileSearch(false);
      setShowReceiptPreview(false);
      setShowArchiveModal(false);
      setShowShiftReport(false);
      setShowTableMoveModal(false);
      setShowUnsavedCartModal(false);
      cashDrawer.close();
    },
  });

  /**
   * Stollarga o'tilganda menyu boshiga qaytariladi.
   *
   * Tanlangan kategoriya va qidiruv ilgari bo'limlar almashganda ham saqlanib
   * qolardi: kassir zalni ko'rish uchun STOLLAR ga chiqib, MENYU ga qaytganda
   * kategoriyalar o'rniga oldingi taomlar ro'yxatiga tushardi. Yangi stol
   * ochilganda ham o'sha ro'yxat chiqar, ya'ni boshqa stolning buyurtmasi
   * eski kategoriyadan boshlanardi.
   */
  useEffect(() => {
    if (activeTab !== 'stollar') return;
    setSelectedCategoryName(null);
    setSearchQuery('');
    setShowMobileSearch(false);
  }, [activeTab]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Derived unique categories dynamically fetched from Database
  const allCategories = useMemo(() => {
    const map = new Map<string, DBCategory>();
    categoriesData.forEach(c => {
      if (c.name && !map.has(normalizeCategoryName(c.name))) {
        map.set(normalizeCategoryName(c.name), c);
      }
    });
    // Also include any categories present on products
    products.forEach(p => {
      if (p.category && !map.has(normalizeCategoryName(p.category))) {
        map.set(normalizeCategoryName(p.category), {
          id: p.category,
          name: p.category,
          icon: 'UtensilsCrossed',
          cafeId: '',
        });
      }
    });
    return applyCategoryOrder(Array.from(map.values()), categoryOrder);
  }, [categoriesData, products, categoryOrder]);

  const handleReorderCategories = useCallback((ordered: DBCategory[]) => {
    const cafeId = getActiveCafeId();
    const ids = ordered.map((c) => c.id || c.name);
    setCategoryOrder(ids);
    writeCafeJson(cafeId, 'category_order', ids);

    // Rahbar (cafe_admin / platform_admin) kirgan bo'lsa serverdagi tartibni
    // ham yangilaymiz — shunda hamma qurilma va QR menyu ham o'sha tartibga o'tadi.
    const role = currentWaiter?.role;
    if (!isOfflineMode && (role === 'cafe_admin' || role === 'platform_admin')) {
      fetch(`${API_BASE_URL}/api/categories`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ ids, cafeId }),
      }).catch(() => {});
    }
  }, [getActiveCafeId, currentWaiter?.role, isOfflineMode, getAuthHeaders]);

  // Product counts per category
  useEffect(() => { ordersRef.current = orders; }, [orders]);

  const cart = useMemo(() => tableCarts[selectedTable] || [], [tableCarts, selectedTable]);

  const [selectedArea, setSelectedArea] = useState<string>(ALL_AREAS);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Tables status & totals (combines DB orders and active draft carts)
  const tables = useMemo(() => {
    return tableDefs.map((def, i) => {
      const numStr = def.number;
      const activeOrder = orders.find(o => o.tableNumber === numStr && isActiveOrder(o.status));
      const draftCart = tableCarts[numStr] || [];
      const draftSubtotal = draftCart.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
      // Holatdan o'qiladi, diskdan emas: sozlama o'zgarganda bu memo qayta
      // hisoblanishi kerak, disk esa React ga hech nima demaydi.
      const draftTotal = draftSubtotal + Math.round((draftSubtotal * serviceFeePercent) / 100);

      // Qoidalar lib/floorPlan.ts da: qaysi holatda stol band, qaysi
      // holatda qulflangan va summa qayerdan olinadi.
      const state = tableState({
        tableNumber: numStr,
        openOrder: activeOrder
          ? {
              id: activeOrder.id,
              total: activeOrder.total,
              waiterId: (activeOrder as any).waiterId,
              waiterName: (activeOrder as any).waiterName,
            }
          : undefined,
        draftTotal: draftCart.length > 0 ? draftTotal : 0,
        holds: tableHolds,
        deviceId,
        user: { id: currentWaiter?.id, name: currentWaiter?.name, role: currentWaiter?.role },
        unsyncedIds,
        reservations,
      });
      const hasCall = waiterCalls.some(wn => (wn || '').trim().toLowerCase() === numStr.trim().toLowerCase());

      return {
        id: `table_${i + 1}`,
        number: numStr,
        area: def.area,
        status: (state.occupied ? 'band' : state.isReserved ? 'bron' : 'bosh') as 'band' | 'bosh' | 'bron',
        total: state.total,
        hasWaiterCall: hasCall,
        heldBy: state.heldBy,
        unsynced: state.unsynced,
        reservation: state.reservation,
      };
    });
  }, [tableDefs, orders, tableCarts, waiterCalls, serviceFeePercent, tableHolds, deviceId, currentWaiter, unsyncedIds, reservations]);

  /* Zonalar kafening o'z stollaridan olinadi. Ilgari bu ro'yxat kodda
     qattiq yozilgan edi ("Asosiy Zal", "VIP Kabinalar"...), shuning uchun
     adminkada qo'shilgan har qanday zona kassa ekranida yo'q edi, kodda
     turgan to'rttasi esa doim 0 ta stol ko'rsatib turardi. */
  const areas = useMemo(() => {
    const seen = new Set<string>();
    for (const t of tables) if (t.area) seen.add(t.area);
    return [ALL_AREAS, ...Array.from(seen).sort((a, b) => a.localeCompare(b, 'uz'))];
  }, [tables]);

  /* Tanlangan zona o'chirilsa yoki qayta nomlansa, ro'yxat bo'sh chiqmasin. */
  const activeArea = areas.includes(selectedArea) ? selectedArea : ALL_AREAS;

  const filteredTables = useMemo(() => {
    if (activeArea === ALL_AREAS) return tables;
    return tables.filter(tb => tb.area === activeArea);
  }, [tables, activeArea]);

  const splitRisk = splitTableRisk({ isDesktopApp: IS_DESKTOP_APP, isOffline: isOfflineMode, tillStatus });

  const handleSelectTable = useCallback((tableNumber: string, ignoreReservation = false) => {
    /*
     * Internet uzilgan paytda BO'SH stol ochilsa — ehtimol u boshqa qurilmada
     * ham ochilgan (2026-10-08, Terassa 1). To'sib qo'ymaymiz: oflayn kassa
     * ishlashi shart. Faqat xodim bilib qolsin.
     */
    if (splitRisk !== 'none' && tables.find((tb) => tb.number === tableNumber)?.status === 'bosh') {
      setToastMessage(t(splitRisk === 'tillOffline' ? 'net.splitRiskTill' : 'net.splitRiskSelf'));
      setTimeout(() => setToastMessage(null), 6000);
    }

    /*
     * Buyurtma boshqa qurilmada yig'ilayotgan stolni ochib bo'lmaydi.
     *
     * Ilgari ochilardi va shu kassada ikkinchi savat boshlanardi. Ikkalasi
     * ham yuborilganda stolda IKKITA ochiq chek paydo bo'lardi: kassa
     * ularning bittasini ko'rsatar, ikkinchisi esa hech qachon yopilmay,
     * ochiq stollar orasida qolib ketardi.
     *
     * Belgi ikki daqiqada eskiradi, ya'ni boshqa qurilma ishni tashlab
     * ketsa, stol o'zi ochiladi.
     */
    if (!ignoreReservation) {
      const clickedTable = tables.find((tb) => tb.number === tableNumber);
      if (clickedTable?.status === 'bron' && clickedTable.reservation) {
        setSelectedReservation(clickedTable.reservation);
        setShowReservationDetailsModal(true);
        return;
      }
    }

    const locked = tables.find((tb) => tb.number === tableNumber)?.heldBy;
    if (locked) {
      setToastMessage(t('table.heldBy', { name: locked }));
      setTimeout(() => setToastMessage(null), 3000);
      return;
    }

    /*
     * Boshqa qurilmada boshlangan savatni shu yerda davom ettirish.
     *
     * Qulf ochilganining o'zi yetmaydi: xodim o'z stolini ochib, savatni
     * BO'SH holda ko'rardi va yozganlari qayerga ketganini tushunmasdi.
     *
     * Faqat shu yerda savat bo'lmaganda yuklanadi — aks holda kassirning
     * hozir yozayotgani serverdagi eskiroq nusxa bilan almashib ketardi.
     */
    const mine = tableCarts[tableNumber] || [];
    if (mine.length === 0) {
      const hold = tableHolds.find(
        (h) => h.deviceId !== deviceId &&
          (h.tableNumber || '').trim().toLowerCase() === tableNumber.trim().toLowerCase(),
      );
      const lines = parseHoldItems(hold?.items);
      if (lines.length > 0) {
        const restored = holdLinesToCart(lines, products);
        if (restored.length > 0) {
          setTableCarts((prev) => ({ ...prev, [tableNumber]: restored }));
        }
      }
    }

    setSelectedArchiveOrder(null);
    setSelectedTable(tableNumber);
    setActiveTab('menyu');
    // Dismiss waiter call when opening the table
    const cafeId = getActiveCafeId();
    if (cafeId && tableNumber) {
      fetch(`${API_BASE_URL}/api/waiter-calls`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
        body: JSON.stringify({ cafeId, tableNumber }),
      }).catch(() => {});
      setWaiterCalls(prev => prev.filter(t => (t || '').trim().toLowerCase() !== tableNumber.trim().toLowerCase()));
    }
  }, [getActiveCafeId, getAuthHeaders, tables, t, tableCarts, tableHolds, deviceId, products, splitRisk]);

  /*
   * `handleSelectTableRef` effektda yangilanadi.
   *
   * Ref klaviatura va bosish hodisalarida o'qiladi (hodisa esa commitdan
   * keyin keladi), shuning uchun render paytida yozish shart emas.
   */
  useEffect(() => {
    handleSelectTableRef.current = handleSelectTable;
  }, [handleSelectTable]);

  const handleSelectCategory = useCallback((categoryName: string) => {
    setSelectedCategoryName(categoryName);
  }, []);

  const handleAddToCart = useCallback((
    product: DBProduct,
    note?: string,
    variant?: ProductVariant,
    takeaway?: boolean,
  ) => {
    if (!selectedModifierProduct && (product.variants?.length || product.addons?.length)) {
      setSelectedModifierProduct(product);
      return;
    }

    const defaultCourse = defaultCourseForProduct(product, categoriesData);

    setTableCarts((prev) => {
      const currentCart = prev[selectedTable] || [];
      /*
       * Bir xil qator: bir xil taom, bir xil O'LCHAM, bir xil izoh va bir xil navbat.
       *
       * O'lcham shartsiz bo'lsa "Mojito Standart" va "Mojito Katta" bitta
       * qatorga qo'shilib ketardi va biri boshqasining narxida sotilardi.
       */
      const sameLine = (item: CartItem) =>
        item.product.id === product.id &&
        (item.selectedVariant?.name || '') === (variant?.name || '') &&
        item.note === note &&
        // Saboy qator alohida: bittasi idishga, bittasi tovoqqa ketadi.
        // Qo'shilib ketsa oshxona ikkalasini bir xil chiqarardi.
        (item.takeaway === true) === (takeaway === true) &&
        itemCourse(item) === defaultCourse;

      if (currentCart.some(sameLine)) {
        return {
          ...prev,
          [selectedTable]: currentCart.map((item) =>
            sameLine(item) ? { ...item, quantity: item.quantity + 1 } : item
          ),
        };
      }
      return {
        ...prev,
        [selectedTable]: [
          ...currentCart,
          {
            lineId: newId(),
            product,
            quantity: 1,
            note,
            selectedVariant: variant,
            ...(takeaway ? { takeaway: true } : {}),
            ...(defaultCourse > 1 ? { course: defaultCourse } : {}),
          },
        ],
      };
    });
  }, [selectedTable, selectedModifierProduct, categoriesData]);

  /*
   * Kameradan o'qilgan shtrix-kod. Qaror `lib/barcodeLookup.ts` da; bu yerda
   * faqat natijani savat va xabarga ulaymiz.
   */
  const handleBarcodeScanned = useCallback((code: string) => {
    const outcome = resolveBarcodeScan(products, code);
    const notify = (message: string) => {
      setToastMessage(message);
      window.setTimeout(() => setToastMessage(null), 2500);
    };

    if (outcome.kind === 'unknown') {
      setUnknownBarcode(code);
      notify(t('toast.barcodeUnknown', { code }));
      return;
    }
    setUnknownBarcode(null);
    if (outcome.kind === 'unavailable') {
      notify(t('toast.barcodeUnavailable', { name: outcome.product.name }));
      return;
    }
    // Tanlash oynasi kamera ustida ochilmasin: avval kamera yopiladi.
    if (outcome.needsChoice) setShowBarcodeScanner(false);
    handleAddToCart(outcome.product);
    if (!outcome.needsChoice) notify(t('toast.barcodeAdded', { name: outcome.product.name }));
  }, [products, handleAddToCart, t]);

  // USB skaner (klaviatura kabi yozadi) — faqat menyu ekranida, ya'ni stol
  // tanlangan paytda: aks holda tovar kassir ko'rmayotgan stolga tushardi.
  useBarcodeWedge(activeTab === 'menyu' && currentWaiter !== null, handleBarcodeScanned);

  const closeBarcodeScanner = useCallback(() => {
    setShowBarcodeScanner(false);
    setUnknownBarcode(null);
  }, []);

  const updateQuantity = useCallback((lineId: string, delta: number) => {
    setTableCarts(prev => {
      const currentCart = prev[selectedTable] || [];
      const updatedCart = currentCart.map(item => {
        if (item.lineId === lineId) {
          const newQty = item.quantity + delta;
          return newQty > 0 ? { ...item, quantity: newQty } : null;
        }
        return item;
      }).filter(Boolean) as CartItem[];
      return { ...prev, [selectedTable]: updatedCart };
    });
  }, [selectedTable]);

  const updateItemNote = useCallback((lineId: string, note: string) => {
    setTableCarts(prev => {
      const currentCart = prev[selectedTable] || [];
      const updatedCart = currentCart.map(item => {
        if (item.lineId === lineId) {
          return { ...item, note };
        }
        return item;
      });
      return { ...prev, [selectedTable]: updatedCart };
    });
  }, [selectedTable]);

  const updateItemCourse = useCallback((lineId: string, course: CourseNumber) => {
    setTableCarts(prev => {
      const currentCart = prev[selectedTable] || [];
      const updatedCart = currentCart.map(item =>
        item.lineId === lineId ? { ...item, course } : item
      );
      return { ...prev, [selectedTable]: updatedCart };
    });
  }, [selectedTable]);

  const activeTableOrder = useMemo(() => {
    return orders.find(o => o.tableNumber === selectedTable && isActiveOrder(o.status)) ?? null;
  }, [orders, selectedTable]);

  const activeTableOrderItems = useMemo(() => {
    if (!activeTableOrder || !activeTableOrder.items) return [];
    try {
      const parsed = typeof activeTableOrder.items === 'string' ? JSON.parse(activeTableOrder.items) : activeTableOrder.items;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, [activeTableOrder]);

  const draftSubtotal = useMemo(() => cart.reduce((sum, item) => sum + (Number(item.product.price) || 0) * (Number(item.quantity) || 1), 0), [cart]);
  const activeSubtotal = useMemo(() => activeTableOrderItems.reduce((sum: number, item: any) => sum + ((Number(item.price) || 0) * (Number(item.quantity) || 1)), 0), [activeTableOrderItems]);

  const subtotal = useMemo(() => activeSubtotal + draftSubtotal, [activeSubtotal, draftSubtotal]);
  /*
   * Chegirma buyurtmaga qo'llangan promo-kod shartlaridan, xizmat haqi esa
   * chegirmagacha bo'lgan summadan — server aynan shunday hisoblaydi. Farq
   * qilsa, to'lovdagi summa serverniki bilan tenglashmay, to'lov rad etiladi.
   */
  const activePromo = useMemo(() => {
    if (activeTableOrder) {
      return parsePromoTerms(activeTableOrder.promo);
    }
    return tableDraftPromos[selectedTable] || null;
  }, [activeTableOrder, tableDraftPromos, selectedTable]);
  const { serviceFee, discount: discountAmount, total: grandTotal } = useMemo(
    () => orderTotals(subtotal, serviceFeePercent, activePromo),
    [subtotal, serviceFeePercent, activePromo]
  );
  const discountPercent = activePromo?.type === 'percent' ? activePromo.value : 0;

  const { handleApplyPromo } = usePromoCode({
    activeTableOrder,
    selectedTable,
    draftSubtotal,
    activeSubtotal,
    isOfflineMode,
    serviceFeePercent,
    ordersRef,
    getAuthHeaders,
    getActiveCafeId,
    readSyncQueue,
    flushNow,
    setOrders,
    persistOrders,
    setTableDraftPromos,
    t,
  });
  const mobileCartCount = useMemo(
    () => activeTableOrderItems.length + cart.length,
    [activeTableOrderItems, cart]
  );

  useEffect(() => {
    if (showMobileSearch) searchInputRef.current?.focus();
  }, [showMobileSearch]);

  // Hisobot DOM ga chiqqanidan keyingina chop etish oynasi ochilsin. `body` ga
  // qo'yilgan klass chop etish paytida ilova daraxtini layoutdan butunlay
  // olib tashlaydi — aks holda hisobot bo'sh qog'ozdan keyin boshlanadi.
  useEffect(() => {
    if (!periodPrint) return;
    document.body.classList.add('printing-report');
    let cancelled = false;

    // Logotip yuklanib bo'lmaguncha kutamiz: chop etish oynasi undan oldin
    // ochilsa, qog'ozga bo'sh joy yoki yarim rasm tushadi.
    const waitForImages = () => {
      const area = document.getElementById('thermal-print-area');
      const images = Array.from(area?.querySelectorAll('img') || []);
      const pending = images
        .filter((img) => !img.complete)
        .map((img) => new Promise<void>((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true });
          img.addEventListener('error', () => resolve(), { once: true });
        }));
      // Sekin tarmoqda ham kassir kutib qolmasin.
      return Promise.race([
        Promise.all(pending),
        new Promise((resolve) => window.setTimeout(resolve, 1500)),
      ]);
    };

    const timer = window.setTimeout(() => {
      waitForImages().then(() => {
        if (cancelled) return;
        window.print();
        document.body.classList.remove('printing-report');
        setPeriodPrint(null);
      });
    }, 60);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.body.classList.remove('printing-report');
    };
  }, [periodPrint]);

  /**
   * Oshxona kvitansiyasini avtomatik chop etadi.
   *
   * Effekt DOM commit dan keyin ishlaydi, ya'ni brauzer yo'liga tushganda
   * `#kitchen-print-area` qog'ozga tayyor turadi. `printing-kitchen` klassi
   * mijoz chekini layoutdan olib tashlaydi — u DOM da doim turadi va
   * klasssiz qog'ozga oshxona buyurtmasi o'rniga o'sha tushardi.
   */
  useEffect(() => {
    if (!kitchenSlipData) return;
    /*
     * Bir xil kvitansiya ikki marta bosilmasin. Effekt `connectedCafeName` yoki
     * `getAuthHeaders` o'zgarganda qayta ishga tushadi; chop etish/navbatga
     * yozish esa bir necha soniya davom etadi. Birinchi nusxa tugamasidan
     * ikkinchisi boshlansa, bir xil qog'oz ikki marta chiqardi.
     */
    if (handledKitchenSlipRef.current === kitchenSlipData) return;
    handledKitchenSlipRef.current = kitchenSlipData;
    const slip = kitchenSlipData;
    // Faqat o'zining kvitansiyasini bo'shatadi: yangisi kelgan bo'lsa unga tegmaydi.
    const clearSlip = () => setKitchenSlipData((cur) => (cur === slip ? null : cur));

    (async () => {
      /*
       * Telefonda kvitansiya navbatga yoziladi. Tarkib birga ketadi:
       * kvitansiya buyurtmaning hammasini emas, o'sha safar qo'shilgan
       * taomlarni bosadi, va buni serverdagi buyurtmadan bilib bo'lmaydi.
       */
      if (!IS_DESKTOP_APP && kitchenSlipData.orderId) {
        const queued = await enqueuePrintJob(
          getAuthHeaders(),
          kitchenSlipData.orderId,
          'kitchen',
          {
            items: kitchenSlipData.items,
            waiterName: kitchenSlipData.waiterName,
            tableNumber: kitchenSlipData.tableNumber,
            time: kitchenSlipData.time,
            slipNumber: kitchenSlipData.slipNumber,
          },
        );
        if (queued.queued) {
          clearSlip();
          // Navbatga yozilgani qog'oz chiqqani degani EMAS: kvitansiyani
          // printer ulangan kassa bosadi va u yopiq bo'lishi mumkin.
          setToastMessage(queued.willPrint ? t('toast.kitchenSlipSent') : t('toast.tillClosedKitchen'));
          window.setTimeout(() => setToastMessage(null), queued.willPrint ? 4000 : 7000);
          return;
        }
      }

      const ok = await printKitchenSlipsRouted(
        kitchenSlipData,
        connectedCafeName || 'INCOME',
        products,
        categoriesData,
      );
      if (ok) {
        clearSlip();
        return;
      }

      document.body.classList.add('printing-kitchen');
      let done = false;
      let timer = 0;
      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        document.body.classList.remove('printing-kitchen');
        clearSlip();
      };
      // `afterprint` ba'zi brauzerlarda umuman chaqirilmaydi — taymer zaxira.
      window.addEventListener('afterprint', finish, { once: true });
      timer = window.setTimeout(finish, 20000);
      window.print();
    })().catch((e) => {
      // Uya har qanday holatda bo'shashi shart. U band qolsa keyingi
      // buyurtmalar ham chop etilmaydi — bitta xato butun oqimni to'xtatadi.
      console.warn('Oshxona kvitansiyasi chop etilmadi:', e);
      clearSlip();
    });
  }, [kitchenSlipData, connectedCafeName, getAuthHeaders]);

  /**
   * QR menyudan kelgan buyurtmani oshxonaga o'zi chop etadi.
   *
   * Kassada berilgan buyurtmaning kvitansiyasi tasdiqlash paytida chiqadi.
   * QR buyurtmani esa hech kim tasdiqlamaydi — kassa uni o'zi bosib
   * chiqarmasa, oshxona buyurtmani umuman ko'rmaydi va ofitsiant ekranga
   * qarab turib og'zaki aytishi kerak bo'ladi.
   *
   * `source` maydoni serverdan keladi. U yo'q bo'lsa (eski server) hech
   * narsa chop etilmaydi: taxmin qilinsa, kassir tasdiqlagan har bir
   * buyurtma ikkinchi marta qog'ozga chiqardi.
   */
  useEffect(() => {
    if (!currentWaiter) return;
    if (!getPrinterSettings().autoPrintQrKitchenSlip) return;
    // Kvitansiya uyasi bitta: bittasi chop etilib bo'lguncha keyingisi kutadi.
    if (kitchenSlipData) return;

    const cafeId = getActiveCafeId();
    const { print, save } = nextQrSlip(
      orders,
      readCafeJson<unknown>(cafeId, 'kitchen_printed', null),
    );
    if (save) writeCafeJson(cafeId, 'kitchen_printed', save);
    if (!print) return;

    const next = orders.find((o) => o.id === print);
    if (!next) return;

    let items: any[] = [];
    try {
      items = typeof next.items === 'string' ? JSON.parse(next.items) : (next.items || []);
    } catch { items = []; }

    setKitchenSlipData({
      tableNumber: next.tableNumber,
      // Ofitsiant yo'q — buyurtmani mijozning o'zi bergan. Oshpaz qog'ozga
      // qarab kimdan so'rashini bilishi kerak, "Offitsiant: —" esa aytmaydi.
      waiterName: 'QR menyu',
      items,
      time: formatClock(new Date()),
      timestamp: new Date().toISOString(),
      // Serverning raqami — kassa o'z hisobini yuritmaydi, aks holda har bir
      // qurilmada raqamlar boshqacha ketardi.
      slipNumber: Number((next as any).dailyNumber) || 0,
    });

    // Kassir ekranga qaramay turgan bo'lishi mumkin, lekin qarasa —
    // buyurtmani printer o'zi olganini bilishi kerak. Bu belgisiz "chiqdimi
    // yo'qmi" degan savolga faqat oshxonaga borib javob topiladi.
    setToastMessage(t('toast.qrToKitchen', { table: next.tableNumber }));
    window.setTimeout(() => setToastMessage(null), 4000);
  }, [orders, kitchenSlipData, currentWaiter, getActiveCafeId]);

  /**
   * Yopilgan stolning chekini bosadi.
   *
   * Sozlamada avtomatik chek o'chirilgan bo'lsa hech nima qilmaydi.
   *
   * Telefondagi PWA kassadagi printerga tega olmaydi, shuning uchun chek
   * serverdagi navbatga yoziladi va uni printer ulangan kassa bosadi.
   * Navbatga yozib bo'lmasa (masalan, internet uzilgan) chek YO'QOLMAYDI:
   * mahalliy yo'lga tushamiz — Bluetooth/Serial printer, bo'lmasa brauzer
   * chop etishi. Ilgari bu natija tekshirilmasdi va chek jimgina yo'q
   * bo'lardi: kassir stolni yopadi, qog'oz chiqmaydi, xabar ham yo'q.
   *
   * Kutilmaydi (`void`): chek bosilishi to'lovni saqlashni ushlab
   * turmasligi kerak.
   */
  const printClosedReceipt = useCallback((closedOrder: any) => {
    if (!closedOrder) return;
    if (!getPrinterSettings().autoPrintReceipt) return;

    void (async () => {
      if (!IS_DESKTOP_APP && closedOrder.id) {
        const queued = await enqueuePrintJob(getAuthHeaders(), String(closedOrder.id), 'receipt');
        if (queued.queued) {
          // Kassa ilovasi yopiq bo'lsa chek navbatda qoladi, lekin HOZIR
          // chiqmaydi. Ofitsiant buni mijoz chekni so'raganda emas, shu
          // yerda bilishi kerak.
          if (!queued.willPrint) {
            setToastMessage(t('toast.tillClosedReceipt'));
            window.setTimeout(() => setToastMessage(null), 7000);
          }
          return;
        }
      }
      await executePrintReceipt(closedOrder, connectedCafeName || 'INCOME', (why) => {
        // Qog'oz chiqmadi. Kassir buni stol yopilgan zahoti bilishi kerak:
        // chekni keyinroq arxivdan qayta bosish mumkin, lekin buning uchun
        // avval chiqmaganini bilish kerak.
        setToastMessage(t('toast.directPrintFailed', { why }));
        window.setTimeout(() => setToastMessage(null), 6000);
      });
    })();
  }, [connectedCafeName, getAuthHeaders]);

  /**
   * Qo'lda chop etish tugmalari uchun.
   *
   * Avval ESC/POS bilan printerga to'g'ridan-to'g'ri yuboriladi; u yo'q yoki
   * ishlamasa, eskisidek brauzer chop etishiga tushadi — ya'ni hech qaysi
   * tugma ishlashdan to'xtamaydi.
   */
  const printReceiptOrFallback = useCallback(async (order: any) => {
    if (!order) return;

    /*
     * Telefondagi PWA kassadagi printerga tega olmaydi, shuning uchun chek
     * navbatga yoziladi va printer ulangan kassa uni bosadi. Bu urinish
     * DESKTOPDA qilinmaydi: u chekni o'zi bosa oladi va serverga borib
     * kelish faqat kechikish qo'shardi.
     */
    if (!IS_DESKTOP_APP && order.id) {
      const queued = await enqueuePrintJob(getAuthHeaders(), String(order.id), 'receipt');
      if (queued.queued) {
        setToastMessage(queued.willPrint ? t('toast.receiptQueued') : t('toast.tillClosedReceipt'));
        window.setTimeout(() => setToastMessage(null), queued.willPrint ? 4000 : 7000);
        return;
      }
      // Navbatga yozilmadi — chek yo'qolmasin, brauzer yo'liga tushamiz.
    }

    const ok = await printReceiptDirect(order, connectedCafeName || 'INCOME');
    if (!ok) {
      const why = getLastPrintError();
      if (why) {
        setToastMessage(t('toast.directPrintFailed', { why }));
        setTimeout(() => setToastMessage(null), 6000);
      }
      // `window.print()` emas: u butun sahifani qog'ozga oladi. Chek termal
      // printerdagi maketning aynan o'zi bo'lib, alohida hujjatda chiqadi.
      await printReceiptViaBrowser(order, connectedCafeName || 'INCOME');
    }
  }, [connectedCafeName, getAuthHeaders]);

  /**
   * Davr hisoboti uchun buyurtmalarni serverdan aniq oraliq bilan oladi.
   *
   * Ilgari hisobot kassadagi keshdan filtrlanardi, kesh esa serverdan faqat
   * oxirgi 200 ta chekni olardi. Band kafeda "oxirgi oy" hisoboti ikki
   * kunlik ma'lumotdan chiqib, to'g'ridek ko'rinardi. Endi oraliq serverga
   * so'raladi; natija baribir kesilgan bo'lsa, kassir buni biladi.
   */
  const fetchOrdersForPeriod = useCallback(async (from: Date | null, to: Date | null, fallback: DBOrder[]): Promise<DBOrder[]> => {
    if (!from && !to) return fallback;
    try {
      const cafeId = getActiveCafeId();
      /*
       * Oraliq chekning YOPILGAN vaqti bo'yicha o'lchanadi.
       *
       * Oraliqning o'zi ham yopilish vaqtlaridan yasaladi (`periodFrom` —
       * eng erta yopilgan chek). Server esa ochilish vaqti bo'yicha
       * filtrlardi, chek esa yopilishidan oldin ochiladi — ya'ni oraliqning
       * birinchi cheki har safar hisobotdan tushib qolardi va hisobot
       * jimgina kam summa ko'rsatardi.
       */
      const params = new URLSearchParams({ cafeId, limit: '2000', by: 'closed' });
      if (from) params.set('from', from.toISOString());
      if (to) params.set('to', to.toISOString());
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/orders?${params}`, { cache: 'no-store', headers: getAuthHeaders() }, REPORT_TIMEOUT_MS);
      if (!res.ok) return fallback;
      const data = await res.json();
      if (!Array.isArray(data)) return fallback;
      if (res.headers.get('X-Result-Truncated') === '1') {
        setToastMessage(t('toast.periodTooBig'));
        setTimeout(() => setToastMessage(null), 6000);
      }
      const servedOnly = (data as DBOrder[]).filter((o) => o.status === 'served');
      return filterOrdersForPeriod(servedOnly, from, to);
    } catch {
      return fallback;
    }
  }, [getActiveCafeId, getAuthHeaders]);

  /**
   * Hisobot davri uchun kassadan olingan pul.
   *
   * Kassaning diskidagi nusxa faqat shu kompyuternikini biladi va faqat
   * bugungisini saqlaydi — hisobot esa istalgan davr uchun chiqariladi.
   * Yiqilsa bo'sh ro'yxat qaytadi: xarajatsiz hisobot chiqqani ma'qul,
   * chiqmagan hisobotdan ko'ra.
   */
  const fetchCashForPeriod = useCallback(async (
    from: Date | null,
    to: Date | null,
    approvalToken?: string,
  ): Promise<any[]> => {
    try {
      const params = new URLSearchParams({ limit: '2000' });
      if (from) params.set('from', from.toISOString());
      if (to) params.set('to', to.toISOString());
      const res = await fetchWithTimeout(
        `${API_BASE_URL}/api/cash-entries?${params}`,
        { cache: 'no-store', headers: getAuthHeaders(approvalToken) },
        REPORT_TIMEOUT_MS,
      );
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  }, [getAuthHeaders]);

  /**
   * Sinovdan haqiqiy ishga o'tish.
   *
   * Serverdagi sinov cheklari o'chirilganda kassaning O'ZIDAGI yozuvlar
   * qolib ketadi, va ulardan ikkitasi jimgina zarar keltiradi: smena
   * hisoboti sinovdagi kassa pulini boshidan jamlab yuradi, navbatda
   * qolgan sinov buyurtmasi esa aloqa tiklanganda endigina tozalangan
   * bazaga qaytib boradi.
   *
   * PIN so'raladi — bu qaytarib bo'lmaydigan amal.
   *
   * Oxirida sahifa qayta yuklanadi. Xotiradagi holat (buyurtmalar, savat,
   * kassa pul harakati) diskdan mustaqil yashaydi: qayta yuklamasak,
   * birinchi o'zgarishda o'sha eski holat diskka qaytib yozilardi.
   */
  const handleFreshStart = useCallback(() => {
    requestAdminPin(() => {
      clearOperationalData(getActiveCafeId());
      setToastMessage(t('printer.freshStartDone'));
      window.setTimeout(() => window.location.reload(), 900);
    });
  }, [requestAdminPin, getActiveCafeId]);

  const { handleRefundOrder, handlePayDebt } = useArchiveOperations({
    orders,
    ordersRef,
    currentWaiter,
    isOfflineMode,
    requestAdminPin,
    getActiveCafeId,
    queuePatchForSync,
    flushNow,
    setOrders,
    setSelectedArchiveOrder,
    setToastMessage,
    setApiError,
    t,
  });

  const { handleSendToKitchen, handleRemoveKitchenItem, waitForKitchenDispatch } = useKitchenDispatch({
    cart,
    selectedTable,
    activeTableOrder,
    activeTableOrderItems,
    draftSubtotal,
    orders,
    ordersRef,
    isOfflineMode,
    currentWaiter,
    serviceFeePercent,
    tableDraftPromos,
    getActiveCafeId,
    sendAppendItems,
    queueOrderForSync,
    flushNow,
    queuePatchForSync,
    requestAdminPin,
    setOrders,
    setTableDraftPromos,
    setTableCarts,
    setKitchenSlipData,
    setToastMessage,
    setApiError,
    setStorageBlockingError,
    t,
  });

  const { handleMoveTable } = useTableMove({
    orders,
    ordersRef,
    tableCarts,
    isOfflineMode,
    serviceFeePercent,
    getActiveCafeId,
    queuePatchForSync,
    queueMergeForSync,
    flushNow,
    setOrders,
    setTableCarts,
    setTableDraftPromos,
    setSelectedTable,
    setToastMessage,
  });

  const { handleCloseTable } = useCheckout({
    orders,
    ordersRef,
    selectedTable,
    tableCarts,
    isOfflineMode,
    currentWaiter,
    serviceFeePercent,
    draftSubtotal,
    tableDraftPromos,
    getActiveCafeId,
    getAuthHeaders,
    sendAppendItems,
    queueOrderForSync,
    flushNow,
    queuePatchForSync,
    printClosedReceipt,
    handleSessionExpired,
    setOrders,
    setTableDraftPromos,
    setTableCarts,
    setSelectedArchiveOrder,
    setShowUnsavedCartModal,
    setToastMessage,
    setApiError,
    setStorageBlockingError,
    t,
  });

  // Filtered Products
  const displayedProducts = useMemo(() => {
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      return products.filter(p => p.name.toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q));
    }
    if (selectedCategoryName) {
      // Kategoriya nomi to'liq mos kelishi shart. Ilgari bu yerda includes()
      // ishlatilgan edi va "Coffee" tanlanganda "Cold Coffee" taomlari ham
      // chiqib ketardi (nom ichma-ich joylashgani uchun).
      const sel = normalizeCategoryName(selectedCategoryName);
      return products.filter(p => normalizeCategoryName(p.category) === sel);
    }
    return [];
  }, [searchQuery, selectedCategoryName, products]);

  // Precomputed category product counts for fast O(1) card render
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const cat of allCategories) {
      const catKey = normalizeCategoryName(cat.name);
      counts[cat.name] = products.filter(
        p => normalizeCategoryName(p.category) === catKey
      ).length;
    }
    return counts;
  }, [allCategories, products]);

  const handlePinKey = useCallback(async (val: string) => {
    setPinError(null);
    if (val === 'C') {
      setPinInput('');
      return;
    }
    if (val === 'DEL') {
      setPinInput(prev => prev.slice(0, -1));
      return;
    }
    if (pinInput.length < 4) {
      const nextPin = pinInput + val;
      setPinInput(nextPin);
      if (nextPin.length === 4) {
        // Live server PIN verification & Auto-Connect & Freeze Check.
        //
        // Faqat tarmoq uzilgani oflayn yo'lga tushiradi. Ilgari bu blokda
        // `res.json()` himoyasiz turardi: nginx 502 ni HTML sahifa bilan
        // qaytarsa, parsing xatosi ham "server yo'q" deb hisoblanar va kirish
        // jimgina bloki yo'q oflayn tekshiruvga tushib ketardi. Endi javob
        // bergan server har doim server javobi sifatida ko'riladi.
        const currentCid = getActiveCafeId();
        let res: Response | null = null;
        try {
          res = await fetchWithTimeout(`${API_BASE_URL}/api/auth/pin`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pin: nextPin, cafeId: currentCid }),
          });
        } catch {
          res = null;
        }

        if (res) {
          const data: any = await res.json().catch(() => ({}));
          if (res.ok && data.success) {
            const matchedCafeId = data.cafe?.slug || data.cafe?.id || DEFAULT_CAFE_ID;
            const matchedCafeName = data.cafe?.name || 'INCOME Restoran';
            const matchedCafeLogo = data.cafe?.logo || '';

            writeGlobalText('cafeId', matchedCafeId);
            writeCafeText(matchedCafeId, 'name', matchedCafeName);
            if (matchedCafeLogo) writeCafeText(matchedCafeId, 'logo', matchedCafeLogo);
            setConnectedCafeName(matchedCafeName);
            setConnectedCafeLogo(matchedCafeLogo);

            const loggedWaiter: DBWaiter = {
              id: data.waiterId || 'waiter-' + Date.now(),
              name: data.waiterName || (data.role === 'cafe_admin' ? `${matchedCafeName} (Kassa)` : 'Offitsiant'),
              role: data.role === 'cafe_admin' ? 'manager' : 'waiter',
            };
            setCurrentWaiter(loggedWaiter);
            setAuthToken(data.token ?? null);
            authTokenRef.current = data.token ?? null;
            writeSession(matchedCafeId, loggedWaiter, data.token ?? null);
            // Aloqa uzilganda shu qurilmadan qayta kirish uchun. PIN emas,
            // uning PBKDF2 hashi saqlanadi.
            rememberCredential(matchedCafeId, {
              pin: nextPin,
              waiterId: loggedWaiter.id,
              name: loggedWaiter.name,
              role: String(data.role || 'waiter'),
              token: data.token,
              cafeName: matchedCafeName,
              cafeLogo: matchedCafeLogo,
            }).catch(() => {});
            setPinInput('');
            setIsCafeFrozen(false);
            fetchData();
            fetchOrders();
            void syncOfflineOrders(data.token ?? null);
          } else {
            if (data.isFrozen) {
              setIsCafeFrozen(true);
              if (data.cafeName) setConnectedCafeName(data.cafeName);
            }
            setPinError(data.error || "PIN kod noto'g'ri!");
            setTimeout(() => setPinInput(''), 600);
          }
        } else {
          // Server yo'q — keshdagi hisob ma'lumotlari bilan oflayn kiramiz.
          const cid = currentCid;

          // Muddat oflaynda ham tekshiriladi: aloqa uzilishidan oldin olingan
          // sana bo'yicha. Busiz muzlatishdan qutulish uchun kassaning
          // tarmog'ini uzib qo'yish kifoya edi.
          const cachedEnd = readCafeText(cid, 'sub_end');
          if (cachedEnd) {
            const endMs = new Date(cachedEnd).getTime();
            if (!isNaN(endMs) && endMs < Date.now()) {
              writeCafeText(cid, 'is_frozen', 'true');
              setIsCafeFrozen(true);
              setPinInput('');
              return;
            }
          }

          let result = null;
          try {
            result = await verifyCachedPin(cid, nextPin);
          } catch { /* WebCrypto yo'q bo'lsa oflayn kirish ham yo'q */ }

          if (result && result.status === 'ok') {
            const cached = result.credential;
            const offlineWaiter: DBWaiter = {
              id: cached.waiterId,
              name: cached.name,
              role: cached.role === 'cafe_admin' ? 'manager' : 'waiter',
            };
            setCurrentWaiter(offlineWaiter);
            // Navbatdagi buyurtmalar aloqa tiklanganda shu token bilan ketadi.
            setAuthToken(result.token ?? null);
            authTokenRef.current = result.token ?? null;
            writeSession(cid, offlineWaiter, result.token ?? null);
            if (cached.cafeName) setConnectedCafeName(cached.cafeName);
            if (cached.cafeLogo) setConnectedCafeLogo(cached.cafeLogo);
            setIsOfflineMode(true);
            setPinInput('');
            // Menyu, stollar va buyurtmalar keshdan ko'tariladi: fetchData
            // avval diskdagi keshni o'qiydi, keyin tarmoqqa urinib ko'radi.
            fetchData();
            setToastMessage('Oflayn rejim: amallar aloqa tiklanganda yuboriladi');
            setTimeout(() => setToastMessage(null), 3500);
          } else if (result && result.status === 'locked') {
            const minutes = Math.max(1, Math.ceil(result.retryAfterSeconds / 60));
            setPinError(`Ko'p marta xato PIN kiritildi. ${minutes} daqiqadan keyin urinib ko'ring`);
            setTimeout(() => setPinInput(''), 1200);
          } else {
            setPinError(
              hasCachedCredentials(cid)
                ? "PIN kod noto'g'ri (oflayn tekshiruv)"
                : "Serverga ulanib bo'lmadi!"
            );
            setTimeout(() => setPinInput(''), 600);
          }
        }
      }
    }
  }, [pinInput, fetchData, fetchOrders, getActiveCafeId, syncOfflineOrders]);

  const handleChangeCafeId = useCallback((newCafeId: string) => {
    const clean = newCafeId.trim().toLowerCase();
    if (!clean) return;
    writeGlobalText('cafeId', clean);
    // Boshqa kafening ro'yxati — eski iz unga mos kelmaydi.
    resetPulse();
    setToastMessage(`Kafe tanlandi: ${clean}`);
    setTimeout(() => setToastMessage(null), 2000);
    fetchData();
  }, [fetchData]);

  if (isCafeFrozen) {
    return <FrozenCafeScreen cafeName={connectedCafeName} onRefresh={fetchData} />;
  }

  if (!currentWaiter) {
    return (
      <>
        <PinLoginScreen
          pinInput={pinInput}
          pinError={pinError}
          currentCafeId={getActiveCafeId()}
          cafeName={connectedCafeName}
          onPinKey={handlePinKey}
          onChangeCafeId={handleChangeCafeId}
        />
        <ToastNotification message={toastMessage} />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col font-sans text-slate-800 antialiased selection:bg-brand-500 selection:text-white">
      <POSHeader
        connectedCafeName={connectedCafeName}
        connectedCafeLogo={connectedCafeLogo}
        activeTab={activeTab}
        onTabChange={(tab) => {
          setActiveTab(tab);
          setShowMobileCart(false);
          setShowMobileSearch(false);
        }}
        onOpenArchive={() => setShowArchiveModal(true)}
        onOpenPrinterSettings={() => setShowPrinterModal(true)}
        onOpenCashDrawer={cashDrawer.open}
        onRefreshOrders={handleManualRefresh}
        isLoading={loading}
        currentWaiter={currentWaiter}
        onLogout={handleLogout}
      />

      {/*
        Diskka yozib-o'qib bo'lmasa ko'rinadi. Ishga tushishda bir marta
        tekshiriladi (checkStorageHealth) — savdo boshlanmasdan oldin
        kassir buni bilishi kerak.
      */}
      {storageHealthWarning && (
        <div className="bg-amber-50 border-b-2 border-amber-300 text-amber-900 px-4 py-2 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 text-center shrink-0">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {t('storage.healthWarning')}
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col lg:flex-row overflow-hidden p-2 sm:p-4 gap-2 sm:gap-4 relative min-h-0">
        {activeTab === 'stollar' ? (
          <POSTablesView
            t={t}
            tables={tables}
            filteredTables={filteredTables}
            areas={areas}
            activeArea={activeArea}
            allAreasLabel={ALL_AREAS}
            onSelectArea={setSelectedArea}
            onSelectTable={handleSelectTable}
            warning={splitRisk === 'none' ? null : t(splitRisk === 'tillOffline' ? 'net.splitRiskTillBanner' : 'net.splitRiskSelfBanner')}
            onOpenReservationModal={() => {
              setReservationDefaultTable(undefined);
              setShowReservationModal(true);
            }}
          />
        ) : (
          /* Light Kassa va Menyu View */
          <>
            <POSMenuView
              t={t}
              selectedCategoryName={selectedCategoryName}
              searchQuery={searchQuery}
              showMobileSearch={showMobileSearch}
              searchInputRef={searchInputRef}
              allCategories={allCategories}
              categoryCounts={categoryCounts}
              displayedProducts={displayedProducts}
              onBackToCategories={() => {
                setSelectedCategoryName(null);
                setSearchQuery('');
                setShowMobileSearch(false);
              }}
              onBackToTables={() => setActiveTab('stollar')}
              onSearchChange={(query) => setSearchQuery(query)}
              onCloseSearch={() => {
                setSearchQuery('');
                setShowMobileSearch(false);
              }}
              onOpenMobileSearch={() => setShowMobileSearch(true)}
              onSelectCategory={handleSelectCategory}
              onReorderCategories={handleReorderCategories}
              onAddToCart={handleAddToCart}
              onOpenBarcodeScanner={() => setShowBarcodeScanner(true)}
            />

            {/* Light Receipt Panel — kompyuterda yon panel, telefonda pastdan
                chiquvchi to'liq ekranli panel. */}
            <div
              onClick={(e) => {
                if (e.target === e.currentTarget) setShowMobileCart(false);
              }}
              className={`${
                showMobileCart
                  ? 'fixed inset-0 z-50 flex items-end bg-slate-900/50 animate-fadeIn'
                  : 'hidden'
              } lg:static lg:z-auto lg:flex lg:items-stretch lg:shrink-0 lg:bg-transparent lg:animate-none`}
            >
              <POSCartSidebar
                onCloseMobile={() => setShowMobileCart(false)}
                selectedTable={selectedTable}
                activeTableOrderItems={activeTableOrderItems}
                cart={cart}
                onRemoveKitchenItem={handleRemoveKitchenItem}
                onUpdateQuantity={updateQuantity}
                onUpdateNote={updateItemNote}
                enableCourses={extractKitchenSections(categoriesData).length > 0}
                onUpdateCourse={updateItemCourse}
                subtotal={subtotal}
                discountPercent={discountPercent}
                discountAmount={discountAmount}
                serviceFeePercent={serviceFeePercent}
                serviceFee={serviceFee}
                grandTotal={grandTotal}
                promo={activePromo}
                canApplyPromo={Boolean(selectedTable)}
                onApplyPromo={handleApplyPromo}
                onSendToKitchen={(targetCourse) => {
                  handleSendToKitchen(targetCourse ? { targetCourse } : undefined);
                  setShowMobileCart(false);
                }}
                onCloseTable={() => {
                  setShowMobileCart(false);
                  void openPaymentAfterDispatch({
                    hasUnsavedCart: cart.length > 0,
                    send: () => handleSendToKitchen({ printSlip: false, sendAll: true }),
                    waitIdle: waitForKitchenDispatch,
                    openPayment: () => setShowPaymentModal(true),
                  });
                }}
                onOpenReceiptPreview={() => setShowReceiptPreview(true)}
                onOpenTableMove={() => setShowTableMoveModal(true)}
              />
            </div>
          </>
        )}
      </main>

      {/* Telefon uchun pastki blok: savat paneli va asosiy navigatsiya */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 rounded-t-2xl overflow-hidden shadow-[0_-6px_20px_rgba(15,23,42,0.18)] pb-[env(safe-area-inset-bottom)] bg-white border-t border-slate-200">
        {activeTab === 'menyu' && !showMobileCart && (
          <button
            onClick={() => setShowMobileCart(true)}
            className="w-full bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between gap-3 active:bg-slate-800 transition-colors"
          >
            <span className="flex items-center gap-3 min-w-0">
              <span className="relative shrink-0">
                <ShoppingBag className="w-6 h-6" />
                {mobileCartCount > 0 && (
                  <span className="absolute -top-2 -right-2.5 bg-brand-400 text-white text-[11px] font-bold w-5 h-5 rounded-full flex items-center justify-center border-2 border-slate-900">
                    {mobileCartCount}
                  </span>
                )}
              </span>
              <span className="text-sm font-bold truncate">{selectedTable}</span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <span className="text-base font-bold">{grandTotal.toLocaleString()} {t('common.currency')}</span>
              <ChevronUp className="w-5 h-5 opacity-80" />
            </span>
          </button>
        )}

        <div className="grid grid-cols-2">
          {[
            { id: 'stollar' as const, label: t('nav.tables'), icon: Grid },
            { id: 'menyu' as const, label: t('nav.menu'), icon: ShoppingBag },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  setShowMobileCart(false);
                  setShowMobileSearch(false);
                }}
                className={`flex flex-col items-center justify-center gap-1 py-2.5 transition-colors ${
                  isActive ? 'text-brand-600' : 'text-slate-400 active:text-slate-600'
                }`}
              >
                <Icon className={`w-6 h-6 ${isActive ? 'stroke-[2.5]' : ''}`} />
                <span className="text-[11px] font-bold">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* POSModals dan OLDIN: xabar (toast) bir xil qatlamda kamera oynasi ustida chiqishi uchun. */}
      {showBarcodeScanner && (
        <BarcodeScannerModal
          onDetected={handleBarcodeScanned}
          onClose={closeBarcodeScanner}
          unknownCode={unknownBarcode}
          // Narxni faqat administrator qo'yadi — tugma ham faqat unga.
          onAddUnknown={
            canManageProducts(currentWaiter?.role)
              ? (code) => void openExternalUrl(newProductAdminUrl(code))
              : undefined
          }
        />
      )}

      <POSModals
        showReceiptPreview={showReceiptPreview}
        onCloseReceiptPreview={() => setShowReceiptPreview(false)}
        onPrintReceiptPreview={() => printReceiptOrFallback({
          id: activeTableOrder?.id || selectedTable,
          createdAt: new Date().toISOString(),
          tableNumber: selectedTable,
          waiterName: (activeTableOrder as any)?.waiterName || currentWaiter?.name || '',
          items: [...activeTableOrderItems, ...cart.map(c => ({
            name: c.product.name, quantity: c.quantity, price: c.product.price, note: c.note,
            takeaway: c.takeaway,
          }))],
          subtotal,
          discountPercent,
          discountAmount,
          serviceFee,
          grandTotal,
          cafeName: connectedCafeName,
          cafeLogo: connectedCafeLogo,
          cafeAddress: connectedCafeAddress,
          cafePhone: connectedCafePhone,
        })}
        selectedTable={selectedTable}
        currentWaiter={currentWaiter}
        activeTableOrderItems={activeTableOrderItems}
        cart={cart}
        subtotal={subtotal}
        discountPercent={discountPercent}
        discountAmount={discountAmount}
        serviceFee={serviceFee}
        grandTotal={grandTotal}
        cafeName={connectedCafeName}
        cafeLogo={connectedCafeLogo}
        cafeAddress={connectedCafeAddress}
        cafePhone={connectedCafePhone}

        showArchiveModal={showArchiveModal}
        onCloseArchiveModal={() => setShowArchiveModal(false)}
        orders={orders}
        archiveSearch={archiveSearch}
        onSearchChange={setArchiveSearch}
        selectedArchiveOrder={selectedArchiveOrder}
        onSelectArchiveOrder={setSelectedArchiveOrder}
        onRefundOrder={handleRefundOrder}
        onPayDebt={handlePayDebt}
        onPrintPeriod={(periodOrders, from, to) => {
          requestAdminPin(async (approvalToken?: string) => {
            const full = await fetchOrdersForPeriod(from, to, periodOrders);
            const spent = await fetchCashForPeriod(from, to, approvalToken);
            setPeriodPrint({
              orders: full,
              cashEntries: spent,
              from,
              to,
              printedBy: currentWaiter?.name || '',
            });
          }, 'admin.pinPeriodReport');
        }}
        onPrintArchiveOrder={() => printReceiptOrFallback(selectedArchiveOrder)}

        kitchenSlipData={kitchenSlipData}

        showShiftReport={showShiftReport}
        onCloseShiftReport={() => setShowShiftReport(false)}
        shiftBacklog={shiftBacklog}
        onRetryFailedSync={retryFailedSync}
        onPrintShiftReport={() => window.print()}
        showCashDrawer={cashDrawer.show}
        cashTransactions={cashDrawer.transactions}
        onAddCashTransaction={cashDrawer.addTransaction}
        onCloseCashDrawer={cashDrawer.close}

        selectedModifierProduct={selectedModifierProduct}
        onCloseModifier={() => setSelectedModifierProduct(null)}
        onAddToCartFromModifier={(modProd, note, variant, takeaway) => {
          handleAddToCart(modProd, note, variant, takeaway);
          setSelectedModifierProduct(null);
        }}

        apiError={apiError}
        onDismissApiError={() => setApiError(null)}

        showAdminPinModal={showAdminPinModal}
        adminPinCafeId={getActiveCafeId()}
        adminPinTitle={t(adminPinTitle)}
        onConfirmAdminPin={(approvalToken) => {
          const action = adminPinAction;
          setShowAdminPinModal(false);
          setAdminPinAction(null);
          if (action) action(approvalToken);
        }}
        onCloseAdminPin={() => {
          setShowAdminPinModal(false);
          setAdminPinAction(null);
        }}

        showTableMoveModal={showTableMoveModal}
        onCloseTableMove={() => setShowTableMoveModal(false)}
        tableDefs={tableDefs}
        onMoveTable={handleMoveTable}

        showReservationModal={showReservationModal}
        onCloseReservationModal={() => setShowReservationModal(false)}
        reservations={reservations}
        reservationDefaultTable={reservationDefaultTable}
        onCreateReservation={handleCreateReservation}
        onCancelReservation={handleCancelReservation}
        onOpenReservedTable={handleOpenReservedTable}

        showReservationDetailsModal={showReservationDetailsModal}
        onCloseReservationDetailsModal={() => {
          setShowReservationDetailsModal(false);
          setSelectedReservation(null);
        }}
        selectedReservation={selectedReservation}

        showPaymentModal={showPaymentModal}
        onClosePaymentModal={() => setShowPaymentModal(false)}
        onConfirmPayment={(cash, card) => {
          setShowPaymentModal(false);
          handleCloseTable(selectedTable, true, { cash, card });
        }}
        onDebtPayment={(debtInfo) => {
          setShowPaymentModal(false);
          handleCloseTable(selectedTable, true, { cash: 0, card: 0, debtCustomer: debtInfo });
        }}

        showUnsavedCartModal={showUnsavedCartModal}
        onCloseUnsavedCartModal={() => setShowUnsavedCartModal(false)}
        onConfirmUnsavedCart={() => {
          setShowUnsavedCartModal(false);
          void openPaymentAfterDispatch({
            hasUnsavedCart: true,
            send: () => handleSendToKitchen({ printSlip: false, sendAll: true }),
            waitIdle: waitForKitchenDispatch,
            openPayment: () => setShowPaymentModal(true),
          });
        }}
        draftSubtotal={draftSubtotal}

        toastMessage={toastMessage}

        periodPrint={periodPrint}

        storageBlockingError={storageBlockingError}
        onDismissStorageBlockingError={() => setStorageBlockingError(null)}

        showPrinterModal={showPrinterModal}
        onClosePrinterModal={() => setShowPrinterModal(false)}
        kitchenSections={extractKitchenSections(categoriesData)}
        products={products}
        categories={categoriesData}
        onPrinterToast={(msg) => {
          setToastMessage(msg);
          setTimeout(() => setToastMessage(null), 2500);
        }}
        onFreshStart={() => {
          setShowPrinterModal(false);
          handleFreshStart();
        }}
      />
    </div>
  );
}
