import React, { useState, useMemo } from 'react';
import { ArrowLeft, Receipt, Search, Printer, ChevronRight, Calendar, Clock, RotateCcw, Utensils, AlertTriangle, PenLine, User, Banknote, CreditCard, Shuffle } from 'lucide-react';
import { DBOrder, DebtPaymentEntry } from '../types';
import { useT } from '../lib/i18n/LanguageProvider';
import { TakeawayTag } from './TakeawayTag';
import { receiptAdjustments } from '../lib/receiptAdjustments';
import { formatDateClock, maskTimeText, normalizeTimeText } from '../lib/timeFormat';

interface ArchiveModalProps {
  show: boolean;
  orders: DBOrder[];
  archiveSearch: string;
  selectedArchiveOrder: DBOrder | null;
  cafeName?: string;
  cafeLogo?: string;
  cafeAddress?: string;
  cafePhone?: string;
  receiptHeader?: string;
  onSearchChange: (q: string) => void;
  onSelectArchiveOrder: (ord: DBOrder | null) => void;
  onRefundOrder?: (ord: DBOrder, reason: string) => void;
  onPayDebt?: (ord: DBOrder, amount: number, method: 'naqd' | 'karta', note?: string) => Promise<boolean | void> | void;
  /** Tanlangan davrdagi sotuvlarni bitta hisobot qilib chop etadi. */
  onPrintPeriod?: (orders: DBOrder[], from: Date | null, to: Date | null) => void;
  onClose: () => void;
  onPrint: () => void;
}

type TimePreset = 'all' | 'today' | 'yesterday' | 'debts' | 'custom';

export const ArchiveModal: React.FC<ArchiveModalProps> = ({
  show,
  orders,
  archiveSearch,
  selectedArchiveOrder,
  cafeName,
  cafeLogo,
  cafeAddress,
  cafePhone,
  receiptHeader,
  onSearchChange,
  onSelectArchiveOrder,
  onRefundOrder,
  onPayDebt,
  onPrintPeriod,
  onClose,
  onPrint,
}) => {
  const t = useT();
  const [showReasonSelect, setShowReasonSelect] = useState(false);
  const [refundReason, setRefundReason] = useState('Mijoz rad etdi');

  // Debt Payment Modal State
  const [showDebtPayModal, setShowDebtPayModal] = useState(false);
  const [payAmountInput, setPayAmountInput] = useState('');
  const [payMethod, setPayMethod] = useState<'naqd' | 'karta'>('naqd');
  const [payNoteInput, setPayNoteInput] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const [isSubmittingPay, setIsSubmittingPay] = useState(false);

  // Time & Date Filtering States
  const [timePreset, setTimePreset] = useState<TimePreset>('all');
  const todayStr = new Date().toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(todayStr);
  const [startTime, setStartTime] = useState('00:00');
  const [endDate, setEndDate] = useState(todayStr);
  const [endTime, setEndTime] = useState('23:59');

  const unpaidDebtsCount = useMemo(() => {
    return orders.filter(
      (o: any) => o.status === 'served' && o.paymentMethod === 'qarz' && !o.refunded
    ).length;
  }, [orders]);

  // Filtered orders list and totals
  const { filteredOrders, totalSum, cashTotal, cardTotal } = useMemo(() => {
    const served = orders.filter((o: any) => o.status === 'served');

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    const yesterdayStart = new Date(todayStart);
    yesterdayStart.setDate(yesterdayStart.getDate() - 1);
    const yesterdayEnd = new Date(todayStart.getTime() - 1);

    const filtered = served.filter((ord: any) => {
      // 1. Text search filter
      if (archiveSearch.trim()) {
        const q = archiveSearch.toLowerCase();
        const matchTable = (ord.tableNumber || '').toLowerCase().includes(q);
        const matchId = (ord.id || '').toLowerCase().includes(q);
        const matchWaiter = (ord.closedBy || ord.waiterName || '').toLowerCase().includes(q);
        const matchCustomer =
          (ord.debtCustomerName || '').toLowerCase().includes(q) ||
          (ord.debtCustomerPhone || '').includes(q);
        if (!matchTable && !matchId && !matchWaiter && !matchCustomer) return false;
      }

      // 2. Preset filter
      if (timePreset === 'debts') {
        return ord.paymentMethod === 'qarz' && !ord.refunded;
      }

      // 3. Date & Time filter
      const dateVal = ord.closedAt ? new Date(ord.closedAt) : (ord.createdAt ? new Date(ord.createdAt) : null);
      if (!dateVal || isNaN(dateVal.getTime())) return timePreset === 'all';

      if (timePreset === 'today') {
        return dateVal >= todayStart && dateVal <= todayEnd;
      } else if (timePreset === 'yesterday') {
        return dateVal >= yesterdayStart && dateVal <= yesterdayEnd;
      } else if (timePreset === 'custom') {
        const start = new Date(`${startDate}T${startTime || '00:00'}:00`);
        const end = new Date(`${endDate}T${endTime || '23:59'}:59`);
        return dateVal >= start && dateVal <= end;
      }
      return true; // 'all'
    });

    filtered.sort((a: any, b: any) => {
      const timeA = a.closedAt ? new Date(a.closedAt).getTime() : (a.createdAt ? new Date(a.createdAt).getTime() : 0);
      const timeB = b.closedAt ? new Date(b.closedAt).getTime() : (b.createdAt ? new Date(b.createdAt).getTime() : 0);
      return timeB - timeA;
    });

    let cash = 0;
    let card = 0;

    // 1. Regular orders closed in this period (excluding qarz)
    filtered.forEach((ord: any) => {
      const tot = ord.total || 0;
      if (ord.refunded) return;
      if (ord.paymentMethod === 'qarz') return;
      if (!Array.isArray(ord.debtPayments) || ord.debtPayments.length === 0) {
        if (ord.paymentMethod === 'aralash') {
          cash += ord.cashAmount || 0;
          card += ord.cardAmount || 0;
        } else if (ord.paymentMethod === 'karta') {
          card += tot;
        } else {
          cash += tot;
        }
      }
    });

    // 2. Add debt collections that occurred within this selected period
    // Qarz qachon ochilganidan qat'i nazar, to'lov bugun (yoki tanlangan davrda) bo'lsa o'sha davr tushumiga qo'shiladi!
    orders.forEach((ord: any) => {
      if (ord.status === 'served' && !ord.refunded && Array.isArray(ord.debtPayments)) {
        ord.debtPayments.forEach((p: any) => {
          const pTime = p?.paidAt ? new Date(p.paidAt).getTime() : 0;
          let inPeriod = false;
          if (timePreset === 'today') {
            inPeriod = pTime >= todayStart.getTime() && pTime <= todayEnd.getTime();
          } else if (timePreset === 'yesterday') {
            inPeriod = pTime >= yesterdayStart.getTime() && pTime <= yesterdayEnd.getTime();
          } else if (timePreset === 'custom') {
            const s = new Date(`${startDate}T${startTime || '00:00'}:00`).getTime();
            const e = new Date(`${endDate}T${endTime || '23:59'}:59`).getTime();
            inPeriod = pTime >= s && pTime <= e;
          } else if (timePreset === 'all' || timePreset === 'debts') {
            inPeriod = true;
          }

          if (inPeriod) {
            const amt = Math.max(0, Number(p.amount) || 0);
            if (p.method === 'karta') card += amt;
            else cash += amt;
          }
        });
      }
    });

    return {
      filteredOrders: filtered,
      totalSum: cash + card,
      cashTotal: cash,
      cardTotal: card,
    };
  }, [orders, archiveSearch, timePreset, startDate, startTime, endDate, endTime]);

  // Hisobot sarlavhasidagi "Boshlanish / Tugash". 'all' uchun chegara yo'q,
  // shuning uchun mavjud cheklarning eng eski va eng yangisini olamiz.
  const [periodFrom, periodTo] = useMemo<[Date | null, Date | null]>(() => {
    const now = new Date();
    if (timePreset === 'today') {
      return [new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0), now];
    }
    if (timePreset === 'yesterday') {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0);
      const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 59, 59);
      return [start, end];
    }
    if (timePreset === 'custom') {
      return [
        new Date(`${startDate}T${startTime || '00:00'}:00`),
        new Date(`${endDate}T${endTime || '23:59'}:59`),
      ];
    }
    const stamps = filteredOrders
      .map((o: any) => (o.closedAt ? new Date(o.closedAt) : (o.createdAt ? new Date(o.createdAt) : null)))
      .filter((d): d is Date => !!d && !isNaN(d.getTime()))
      .sort((a, b) => a.getTime() - b.getTime());
    return stamps.length ? [stamps[0], stamps[stamps.length - 1]] : [null, null];
  }, [timePreset, startDate, startTime, endDate, endTime, filteredOrders]);

  const handleConfirmDebtPayment = async () => {
    if (!selectedArchiveOrder || !onPayDebt) return;
    const amount = Number(payAmountInput);
    if (!amount || isNaN(amount) || amount <= 0) {
      setPayError(t('archive.debtPayInvalidAmount'));
      return;
    }

    const existingPayments = Array.isArray(selectedArchiveOrder.debtPayments)
      ? selectedArchiveOrder.debtPayments
      : [];
    const paidSoFar = existingPayments.reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0);
    const remainingDebt = Math.max(0, (selectedArchiveOrder.total || 0) - paidSoFar);

    if (amount > remainingDebt) {
      setPayError(t('archive.debtPayAmountExceeds', { max: remainingDebt.toLocaleString(), currency: t('common.currency') }));
      return;
    }

    try {
      setIsSubmittingPay(true);
      setPayError(null);
      await onPayDebt(selectedArchiveOrder, amount, payMethod, payNoteInput.trim() || undefined);
      setShowDebtPayModal(false);
    } catch (err: any) {
      setPayError(err?.message || t('archive.debtPayError'));
    } finally {
      setIsSubmittingPay(false);
    }
  };

  /*
   * Bitta tugma — bitta ma'no.
   *
   * Oldin bitta oynada ikki xil "ortga" yo'li bor edi: sarlavhadagi × ham,
   * "Ro'yxatga qaytish" tugmasi ham. Birinchisi chekni yopardi, ikkinchisi
   * faqat ro'yxatga qaytarardi — kassir nima bosishidan qat'i nazar
   * natijani oldindan bashorat qila olmasdi. Endi tugma bitta va har doim
   * bir pog'ona orqaga oladi: chekda "Orqaga" (ro'yxatga), ro'yxatda ×
   * (oynani yopadi). Chekda × qolmaydi — u ro'yxatga qaytarishi
   * ko'rinishidan bilinmasdi.
   *
   * Fon ustiga bosish ham aynan shu ishni qiladi: u "bekor qilish" deb
   * o'qiladi, demak xuddi shu tugma bilan bir xil bo'lishi kerak.
   */
  const handleDismiss = () => {
    if (selectedArchiveOrder) onSelectArchiveOrder(null);
    else onClose();
  };

  /*
   * Xulosa — bitta qatorga sig'adigan qilib.
   *
   * Avval har bir ko'rsatkich o'z chipiga ega edi va yettita chip ikki
   * qatorga yorilib, "JAMI" oxirida qolardi. Oyna allaqachon balandda
   * egilgan, qator esa ikki marta o'lchandi.
   *
   * Endi "JAMI" — kunlik asosiy savolning javobi — birinchi va yagona
   * ko'rinchi element. Uning yonida tarkibi kichik matn bilan ketadi:
   * nechta chek, naqd, karta.
   *
   * Qaytarilgan, qarz qoldig'i va undirilgan qarz bu yerda yo'q: ular
   * qatorni yana ikkinchi satrga yorib yuborardi. Qarzlar "Qarzlar"
   * tabida va chek ichida ko'rinadi.
   */
  const summaryItems: {
    label: string;
    value: string;
    labelClass: string;
    valueClass: string;
  }[] = [
    {
      label: t('archive.found'),
      value: t('archive.receiptCount', { n: filteredOrders.length }),
      labelClass: 'text-slate-400',
      valueClass: 'text-slate-700',
    },
    {
      label: t('common.cashLabel'),
      value: `${cashTotal.toLocaleString()} ${t('common.currency')}`,
      labelClass: 'text-slate-400',
      valueClass: 'text-slate-700',
    },
    {
      label: t('common.cardLabel'),
      value: `${cardTotal.toLocaleString()} ${t('common.currency')}`,
      labelClass: 'text-slate-400',
      valueClass: 'text-slate-700',
    },
  ];

  if (!show) return null;

  const isDebtOrder = selectedArchiveOrder?.paymentMethod === 'qarz';
  const debtPayments = Array.isArray(selectedArchiveOrder?.debtPayments)
    ? selectedArchiveOrder.debtPayments
    : [];
  const debtPaidSoFar = debtPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const debtRemaining = Math.max(0, (selectedArchiveOrder?.total || 0) - debtPaidSoFar);
  const { discount, serviceFee, serviceFeePercent } = receiptAdjustments(selectedArchiveOrder ?? {});
  // Qarz cheki keng ekranda ikki ustun: chek va qarz bitta ustunda past
  // kassa ekraniga sig'masdi, tugmalar pastda ko'rinmay qolardi.
  const receiptWidthClass = isDebtOrder ? 'max-w-md md:max-w-4xl' : 'max-w-md';

  return (
    <div onClick={handleDismiss} className="fixed inset-0 bg-slate-900/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 z-50 animate-fadeIn">
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-3xl p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:p-6 w-full sm:w-[94vw] max-w-6xl h-[92dvh] sm:h-[90vh] shadow-2xl flex flex-col gap-3 sm:gap-4 border border-slate-200 overflow-hidden"
      >
        
        {/* Header Bar */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 shrink-0">
          <div className="flex items-center gap-3">
            {selectedArchiveOrder ? (
              <button
                type="button"
                onClick={handleDismiss}
                title={t('archive.backToList')}
                className="min-h-11 px-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 flex items-center gap-2 font-bold text-sm transition-colors cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-5 h-5" aria-hidden="true" />
                {t('common.back')}
              </button>
            ) : (
              <div className="bg-brand-50 p-2 sm:p-2.5 rounded-2xl text-brand-500 border border-brand-100 shrink-0">
                <Receipt className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
            )}
            <div>
              <h3 className="font-bold text-base sm:text-lg text-slate-900 leading-tight">
                {t('archive.title')}
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                {t('archive.subtitle')}
              </p>
            </div>
          </div>
          {!selectedArchiveOrder && (
            <button
              onClick={handleDismiss}
              aria-label={t('common.close')}
              title={t('common.close')}
              className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center font-bold text-lg transition-colors cursor-pointer shrink-0"
            >
              ×
            </button>
          )}
        </div>

        {selectedArchiveOrder ? (
          /* SINGLE RECEIPT PREVIEW VIEW */
          <div className="flex flex-col gap-3 flex-1 min-h-0">
            <div className="flex-1 min-h-0 overflow-y-auto">
              <div className={`${receiptWidthClass} mx-auto w-full p-1 grid gap-3 items-start ${isDebtOrder ? 'md:grid-cols-2 md:gap-4' : ''}`}>
                <div
                  id="printable-receipt"
                  className={`${
                    selectedArchiveOrder.paymentMethod === 'qarz'
                      ? 'bg-rose-50/90 border-2 border-rose-300 shadow-md shadow-rose-100 ring-2 ring-rose-100/50'
                      : 'bg-amber-50/50 border-2 border-amber-200/80 shadow-sm'
                  } p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl font-mono text-xs sm:text-sm text-slate-800 space-y-2.5 sm:space-y-3 min-w-0 transition-all`}
                >
                  <div className="text-center space-y-1 border-b-2 border-dashed border-slate-400 pb-3">
                    <div className="flex flex-col items-center justify-center gap-1">
                      {cafeLogo ? (
                        <img src={cafeLogo} alt={cafeName} className="w-12 h-12 rounded-xl object-contain mx-auto" />
                      ) : (
                        <img src="/receipt-logo.png" alt="INCOME" className="w-10 h-10 object-contain mx-auto" />
                      )}
                      <h4 className="font-bold text-2xl text-slate-900 tracking-wider uppercase">{cafeName || 'INCOME RESTORAN'}</h4>
                    </div>
                    {receiptHeader && (
                      <p className="text-xs text-brand-700 font-bold">{receiptHeader}</p>
                    )}
                    {cafeAddress && (
                      <p className="text-xs text-slate-600 font-medium">{cafeAddress}</p>
                    )}
                    {cafePhone && (
                      <p className="text-xs text-slate-600 font-medium">{cafePhone.startsWith('Tel') ? cafePhone : `Tel: ${cafePhone}`}</p>
                    )}
                    <p className="text-xs text-slate-600 font-semibold">{t('archive.closedReceipt')}{selectedArchiveOrder.id.slice(-6)}</p>
                    {selectedArchiveOrder.closedAt && (
                      <p className="text-xs text-slate-600 font-medium">Sana: {formatDateClock(selectedArchiveOrder.closedAt)}</p>
                    )}
                    <p className="text-xs text-slate-900 font-bold mt-0.5">
                      {/* closedBy — serverda qayd etilgan, to'lovni qabul qilgan
                          xodim. Ilgari bu yerda `currentWaiter` zaxira sifatida
                          turardi va har bir eski chekka hozir kassada turgan
                          odamning nomini yozib qo'yardi. Ma'lum bo'lmasa ochiq
                          aytiladi, taxmin qilinmaydi. */}
                      {t('archive.waiterLabel')}{' '}
                      {selectedArchiveOrder.closedBy || selectedArchiveOrder.waiterName || t('archive.unknown')}
                    </p>
                  </div>

                  <div className="flex justify-between items-center text-sm font-semibold text-slate-800 border-b-2 border-dashed border-slate-400 pb-2.5">
                    <span className="font-bold text-lg text-slate-900">{selectedArchiveOrder.tableNumber}</span>
                    {selectedArchiveOrder.refunded ? (
                      <span className="bg-rose-100 text-rose-800 px-3 py-0.5 rounded-xl font-bold text-xs">{t('archive.refunded')}</span>
                    ) : isDebtOrder ? (
                      <span className="bg-rose-100 text-rose-800 border border-rose-300 px-3 py-0.5 rounded-xl font-bold text-xs flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-rose-600" />
                        <span>{t('payment.debt')}</span>
                      </span>
                    ) : (
                      <span className="bg-emerald-100 text-emerald-800 px-3 py-0.5 rounded-xl font-bold text-xs">{t('archive.paid')}</span>
                    )}
                  </div>

                  {selectedArchiveOrder.refunded && selectedArchiveOrder.refundReason && (
                      <div className="bg-rose-50 border border-rose-200 p-2.5 rounded-2xl text-xs text-rose-800 font-bold">
                        <AlertTriangle className="w-3.5 h-3.5 inline mr-1" />{t('archive.refundReasonLabel')} {selectedArchiveOrder.refundReason}
                      </div>
                  )}

                  <div className="space-y-2 pt-1">
                    {(() => {
                      let items: any[] = [];
                      try {
                        items = typeof selectedArchiveOrder.items === 'string' ? JSON.parse(selectedArchiveOrder.items) : (selectedArchiveOrder.items || []);
                      } catch {
                        items = [];
                      }

                      return items.length === 0 ? (
                        <p className="text-center text-xs text-slate-400 py-2">{t('archive.noItems')}</p>
                      ) : (
                        items.map((item: any, idx: number) => (
                          <div key={idx} className="flex justify-between items-start text-xs pb-1.5 border-b border-slate-100 last:border-b-0">
                            <div className="flex-1 pr-2">
                              <p className="font-bold text-slate-900 text-sm">
                                {item.name}
                                <TakeawayTag item={item} className="ml-1.5" />
                              </p>
                              <p className="text-[11px] text-slate-600 font-medium">{item.quantity} x {(item.price || 0).toLocaleString()} {t('common.currency')}</p>
                              {(item.note || item.notes) && (
                                <p className="text-[11px] font-semibold text-amber-900 mt-0.5">
                                  <PenLine className="w-3 h-3 inline mr-0.5" />{item.note || item.notes}
                                </p>
                              )}
                            </div>
                            <span className="font-bold text-slate-900 text-sm">{((item.price || 0) * (item.quantity || 1)).toLocaleString()} {t('common.currency')}</span>
                          </div>
                        ))
                      );
                    })()}
                  </div>

                  <div className="space-y-1.5 border-t-2 border-dashed border-slate-400 pt-2.5 mt-1 text-xs font-medium">
                    {discount > 0 && (
                      <div className="flex justify-between text-slate-700 text-xs">
                        <span>{t('print.discount')}:</span>
                        <span className="font-semibold">-{discount.toLocaleString()} {t('common.currency')}</span>
                      </div>
                    )}
                    {serviceFee > 0 && (
                      <div className="flex justify-between text-slate-700 text-xs">
                        <span>{t('print.serviceFeePct', { n: serviceFeePercent })}:</span>
                        <span className="font-semibold">{serviceFee.toLocaleString()} {t('common.currency')}</span>
                      </div>
                    )}
                    <div className="flex justify-between font-bold text-base text-slate-900 pb-1">
                      <span>{t('archive.totalPaid')}</span>
                      <span className="text-xl text-slate-950 font-bold">{(selectedArchiveOrder.total || 0).toLocaleString()} {t('common.currency')}</span>
                    </div>
                    {selectedArchiveOrder.paymentMethod === 'aralash' ? (
                      <>
                        <div className="flex justify-between text-slate-700 text-xs">
                          <span className="flex items-center gap-1"><Banknote className="w-3.5 h-3.5" /> {t('common.cashLabel')}</span>
                          <span className="font-semibold">{(selectedArchiveOrder.cashAmount || 0).toLocaleString()} {t('common.currency')}</span>
                        </div>
                        <div className="flex justify-between text-slate-700 text-xs">
                          <span className="flex items-center gap-1"><CreditCard className="w-3.5 h-3.5" /> {t('common.cardLabel')}</span>
                          <span className="font-semibold">{(selectedArchiveOrder.cardAmount || 0).toLocaleString()} {t('common.currency')}</span>
                        </div>
                      </>
                    ) : selectedArchiveOrder.paymentMethod === 'qarz' ? (
                      <div className="flex justify-between text-rose-700 text-xs font-bold">
                        <span>{t('archive.debtStatus')}</span>
                        <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> {t('archive.debtStatusLabel')}</span>
                      </div>
                    ) : (
                      <div className="flex justify-between text-slate-700 text-xs">
                        <span>{t('cart.paymentType')}</span>
                        <span className="font-bold uppercase flex items-center gap-1">
                          {selectedArchiveOrder.paymentMethod === 'karta'
                            ? <><CreditCard className="w-3.5 h-3.5" /> {t('common.card')}</>
                            : <><Banknote className="w-3.5 h-3.5" /> {t('common.cash')}</>}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                  {/* Qarzdorlik ma'lumotlari kartasi */}
                  {isDebtOrder && (
                    <div className="bg-rose-50 border border-rose-200 p-3.5 rounded-2xl text-xs space-y-2 font-sans">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-rose-900 flex items-center gap-1.5 text-sm">
                          <Clock className="w-4 h-4 text-rose-600" /> {t('archive.debtDetails')}
                        </span>
                        <span className="bg-rose-100 text-rose-800 text-[10px] font-bold px-2 py-0.5 rounded-full border border-rose-300">
                          {debtPaidSoFar > 0 ? t('archive.debtPartialPaid') : t('archive.debtUnpaid')}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-slate-700">
                        <div>
                          <span className="text-slate-400 block text-[10px]">{t('archive.debtCustomer')}</span>
                          <strong className="text-slate-900 font-bold">{selectedArchiveOrder.debtCustomerName || t('archive.debtCustomerDefault')}</strong>
                          {selectedArchiveOrder.debtCustomerPhone && (
                            <p className="text-slate-500 font-medium text-[11px]">{selectedArchiveOrder.debtCustomerPhone}</p>
                          )}
                        </div>
                        {selectedArchiveOrder.debtDueDate && (
                          <div>
                            <span className="text-slate-400 block text-[10px]">{t('archive.debtDueDate')}</span>
                            <strong className="text-slate-900 font-bold">{new Date(selectedArchiveOrder.debtDueDate).toLocaleDateString()}</strong>
                          </div>
                        )}
                      </div>
                      {selectedArchiveOrder.debtNote && (
                        <div className="text-slate-600 bg-white/80 p-2 rounded-xl border border-rose-100 italic text-[11px]">
                          {t('print.note')}: {selectedArchiveOrder.debtNote}
                        </div>
                      )}
                      <div className="border-t border-rose-200/60 pt-2 flex items-center justify-between font-semibold">
                        <span className="text-slate-600">{t('archive.debtTotalBill')}</span>
                        <span className="text-slate-900 font-bold">{(selectedArchiveOrder.total || 0).toLocaleString()} {t('common.currency')}</span>
                      </div>
                      {debtPaidSoFar > 0 && (
                        <div className="flex items-center justify-between text-emerald-700 font-semibold">
                          <span>{t('archive.debtPaidAmount')}</span>
                          <span className="font-bold">+{debtPaidSoFar.toLocaleString()} {t('common.currency')}</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between text-rose-700 font-bold text-sm bg-rose-100/70 p-2 rounded-xl">
                        <span>{t('archive.debtRemaining')}</span>
                        <span className="text-base font-extrabold">{debtRemaining.toLocaleString()} {t('common.currency')}</span>
                      </div>

                      {debtPayments.length > 0 && (
                        <div className="space-y-1 pt-1">
                          <span className="text-[10px] font-bold text-slate-500 block">{t('archive.debtPrevPayments')}</span>
                          {debtPayments.map((p: any, idx: number) => (
                            <div key={p.id || idx} className="flex items-center justify-between text-[11px] bg-white/90 px-2 py-1 rounded-lg border border-rose-100">
                              <span className="text-slate-600">
                                {idx + 1}. {p.paidAt ? formatDateClock(new Date(p.paidAt)) : ''} ({p.method === 'karta' ? t('common.card') : t('common.cash')})
                              </span>
                              <span className="font-bold text-emerald-700">+{p.amount.toLocaleString()} {t('common.currency')}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
              </div>
            </div>

            {/* Tugmalar aylanadigan qismdan tashqarida: chek uzun bo'lsa ham ko'rinib turadi. */}
            <div className="shrink-0 border-t border-slate-100 pt-3 space-y-3">
              {showReasonSelect && (
                <div className="bg-rose-50 border border-rose-200 p-4 rounded-3xl max-w-lg mx-auto space-y-3 shadow-sm">
                  <p className="font-bold text-sm text-rose-900 text-center">{t('archive.refundReason')}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {['Mijoz rad etdi', 'Sifat yetarsiz', 'Xato to\'lov'].map((reason) => (
                      <button
                        key={reason}
                        onClick={() => setRefundReason(reason)}
                        className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                          refundReason === reason
                            ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {reason}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <button
                      onClick={() => {
                        if (onRefundOrder) onRefundOrder(selectedArchiveOrder, refundReason);
                        setShowReasonSelect(false);
                      }}
                      className="bg-rose-600 hover:bg-rose-700 text-white font-bold py-3 sm:py-2.5 px-2 rounded-xl text-xs cursor-pointer shadow-md transition-all active:scale-98"
                    >
                      {t('archive.confirmAdminPin')}
                    </button>
                    <button
                      onClick={() => setShowReasonSelect(false)}
                      className="bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold py-3 sm:py-2.5 px-2 rounded-xl text-xs cursor-pointer transition-all active:scale-98"
                    >
                      {t('common.cancel')}
                    </button>
                  </div>
                </div>
              )}

              {(() => {
                const canPayDebt = selectedArchiveOrder.paymentMethod === 'qarz' && !!onPayDebt && !selectedArchiveOrder.refunded;
                const canRefund = !selectedArchiveOrder.refunded && !!onRefundOrder && !showReasonSelect;
                const colsClass = canPayDebt && canRefund ? 'grid-cols-3' : (canPayDebt || canRefund ? 'grid-cols-2' : 'grid-cols-1');

                return (
                  <div className={`grid ${colsClass} gap-2 ${receiptWidthClass} mx-auto w-full`}>
                    <button
                      onClick={onPrint}
                      className="h-11 px-2 bg-brand-500 hover:bg-brand-600 text-white font-bold rounded-xl text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap shadow-xs transition-all cursor-pointer active:scale-98"
                    >
                      <Printer className="w-3.5 h-3.5 shrink-0" />
                      <span>{t('archive.printShort')}</span>
                    </button>

                    {canPayDebt && (
                      <button
                        onClick={() => {
                          const existingPayments = Array.isArray(selectedArchiveOrder.debtPayments)
                            ? selectedArchiveOrder.debtPayments
                            : [];
                          const paidSoFar = existingPayments.reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0);
                          const remainingDebt = Math.max(0, (selectedArchiveOrder.total || 0) - paidSoFar);
                          setPayAmountInput(String(remainingDebt));
                          setPayMethod('naqd');
                          setPayNoteInput('');
                          setPayError(null);
                          setShowDebtPayModal(true);
                        }}
                        className="h-11 px-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap shadow-xs shadow-emerald-600/20 transition-all cursor-pointer active:scale-98"
                      >
                        <Banknote className="w-3.5 h-3.5 shrink-0" />
                        <span>{t('archive.payDebt')}</span>
                      </button>
                    )}

                    {canRefund && (
                      <button
                        onClick={() => setShowReasonSelect(true)}
                        className="h-11 px-2 bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 hover:border-rose-300 font-bold rounded-xl text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all cursor-pointer active:scale-98"
                      >
                        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                        <span>{t('archive.refundAction')}</span>
                      </button>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        ) : (
          /* ARCHIVE LIST & CONTROLS VIEW */
          <div className="flex flex-col gap-3 flex-1 overflow-hidden">
            
            {/* Top Row: Search Input + Time Presets */}
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <div className="relative flex-1 w-full min-w-0 sm:min-w-[280px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type="text"
                  placeholder={t('archive.searchPlaceholder')}
                  value={archiveSearch}
                  onChange={(e) => onSearchChange(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-4 py-2 text-sm font-medium text-slate-900 focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100 focus:bg-white transition-all shadow-2xs"
                />
              </div>

              {/* Time Presets Toolbar */}
              {/*
                To'rttasi bitta qatorda, teng ulushda.
                Ilgari qator yonga surilardi va oxirgi tugma ekrandan
                chiqib ketardi — surilishini esa hech narsa ko'rsatmasdi,
                ya'ni sana oralig'ini ochadigan tugma yo'qdek edi.
              */}
              <div className="flex flex-wrap sm:grid sm:grid-cols-5 gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 w-full sm:w-auto sm:shrink-0">
                {[
                  { id: 'all', label: t('archive.filterAll') },
                  { id: 'today', label: t('archive.filterToday') },
                  { id: 'yesterday', label: t('archive.filterYesterday') },
                  {
                    id: 'debts',
                    label: (
                      <span className="flex items-center justify-center gap-1">
                        <span>{t('archive.filterDebts')}</span>
                        {unpaidDebtsCount > 0 && (
                          <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                            timePreset === 'debts' ? 'bg-white text-rose-600' : 'bg-rose-500 text-white'
                          }`}>
                            {unpaidDebtsCount}
                          </span>
                        )}
                      </span>
                    ),
                  },
                  { id: 'custom', label: t('archive.filterCustom') },
                ].map((preset) => (
                  <button
                    key={preset.id}
                    onClick={() => setTimePreset(preset.id as TimePreset)}
                    className={`px-1.5 sm:px-3 py-1.5 rounded-xl font-bold text-[11px] sm:text-xs transition-all whitespace-nowrap truncate cursor-pointer ${
                      timePreset === preset.id
                        ? preset.id === 'debts'
                          ? 'bg-rose-600 text-white shadow-sm'
                          : 'bg-brand-500 text-white shadow-xs'
                        : preset.id === 'debts'
                        ? 'text-rose-700 hover:bg-rose-50'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Custom Date & Time Range Pickers (only when custom active) */}
            {timePreset === 'custom' && (
              <div className="bg-slate-50 border border-slate-200 p-3.5 rounded-2xl flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 sm:gap-4 text-sm shrink-0 animate-fadeIn">
                <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 flex-1 w-full min-w-0 sm:min-w-[260px]">
                  <span className="font-semibold text-slate-600 text-sm shrink-0">{t('archive.periodStart')}</span>
                  <div className="flex items-center gap-2 min-w-0 w-full sm:flex-1">
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-semibold text-slate-800 focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100 shadow-2xs min-w-0 flex-1"
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      value={startTime}
                      onChange={(e) => setStartTime(maskTimeText(e.target.value))}
                      onBlur={(e) => setStartTime(normalizeTimeText(e.target.value, '00:00'))}
                      placeholder="00:00"
                      maxLength={5}
                      className="bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-semibold text-slate-800 focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100 shadow-2xs min-w-0 w-28 text-center shrink-0 tabular-nums"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 flex-1 w-full min-w-0 sm:min-w-[260px]">
                  <span className="font-semibold text-slate-600 text-sm shrink-0">{t('archive.periodEnd')}</span>
                  <div className="flex items-center gap-2 min-w-0 w-full sm:flex-1">
                    <input
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-semibold text-slate-800 focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100 shadow-2xs min-w-0 flex-1"
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      value={endTime}
                      onChange={(e) => setEndTime(maskTimeText(e.target.value))}
                      onBlur={(e) => setEndTime(normalizeTimeText(e.target.value, '23:59'))}
                      placeholder="23:59"
                      maxLength={5}
                      className="bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-semibold text-slate-800 focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100 shadow-2xs min-w-0 w-28 text-center shrink-0 tabular-nums"
                    />
                  </div>
                </div>

                <button
                  onClick={() => {
                    setStartDate(todayStr);
                    setEndDate(todayStr);
                    setStartTime('00:00');
                    setEndTime('23:59');
                  }}
                  className="self-end sm:self-auto shrink-0 h-11 sm:h-auto px-4 sm:p-2.5 flex items-center justify-center gap-1.5 bg-white hover:bg-slate-100 text-slate-600 rounded-lg border border-slate-200 cursor-pointer shadow-2xs active:scale-95 transition-transform"
                  title={t('archive.reset')}
                >
                  <RotateCcw className="w-4 h-4" />
                  <span className="sm:hidden font-semibold text-sm">{t('archive.backToToday')}</span>
                </button>
              </div>
            )}

            {/* Quick Summary Bar */}
            <div className="bg-slate-50 border border-slate-200 px-2 py-1.5 rounded-xl flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-3 gap-y-1.5 shrink-0">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
                {/*
                  JAMI birinchi bo'lib turadi: kunlik hisobotda asosiy savol
                  "qancha tushum bo'ldi" — qolganlari uning tarkibi.
                */}
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 text-white px-2.5 py-0.5 text-sm shadow-xs shrink-0">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-white/75">{t('common.total')}</span>
                  <span className="font-bold tabular-nums">{totalSum.toLocaleString()} {t('common.currency')}</span>
                </span>

                {summaryItems.map((item) => (
                  <span key={item.label} className="inline-flex items-center gap-1.5 text-xs">
                    <span className="text-slate-300 text-[10px] select-none" aria-hidden="true">·</span>
                    <span className={`font-semibold uppercase tracking-wide whitespace-nowrap ${item.labelClass}`}>
                      {item.label}
                    </span>
                    <span className={`font-bold tabular-nums whitespace-nowrap ${item.valueClass}`}>
                      {item.value}
                    </span>
                  </span>
                ))}
              </div>
              {onPrintPeriod && (
                <button
                  onClick={() => onPrintPeriod(filteredOrders, periodFrom, periodTo)}
                  disabled={filteredOrders.length === 0}
                  title={t('archive.printReportHint')}
                  className="h-8 px-3 inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 border border-slate-200 font-bold text-xs shadow-2xs cursor-pointer active:scale-95 transition-transform shrink-0"
                >
                  <Printer className="w-3.5 h-3.5 text-brand-500" />
                  <span>{t('archive.printReport')}</span>
                </button>
              )}
            </div>

            {/* Expanded Orders Scroll Area (Takes All Remaining Height) */}
            <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-1.5">
              {filteredOrders.length === 0 ? (
                <div className="text-center py-16 text-slate-400 bg-slate-50 rounded-3xl border-2 border-dashed border-slate-200">
                  <Receipt className="w-12 h-12 mx-auto mb-2 opacity-40 text-slate-300" />
                  <p className="font-semibold text-sm text-slate-700">{t('archive.nothingInPeriod')}</p>
                  <p className="text-xs text-slate-400 mt-0.5">{t('archive.tryAnotherPeriod')}</p>
                </div>
              ) : (
                filteredOrders.map((ord: any) => {
                  let itemsCount = 0;
                  try {
                    const parsed = typeof ord.items === 'string' ? JSON.parse(ord.items) : ord.items;
                    if (Array.isArray(parsed)) itemsCount = parsed.length;
                  } catch {}

                  const isDebt = ord.paymentMethod === 'qarz';
                  const payments: DebtPaymentEntry[] = Array.isArray(ord.debtPayments) ? ord.debtPayments : [];
                  const paidSoFar = payments.reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0);
                  const remainingDebt = Math.max(0, (ord.total || 0) - paidSoFar);

                  const orderDate = ord.closedAt ? new Date(ord.closedAt) : (ord.createdAt ? new Date(ord.createdAt) : null);

                  return (
                    <div
                      key={ord.id}
                      onClick={() => onSelectArchiveOrder(ord)}
                      className={`${
                        isDebt
                          ? 'bg-rose-50/80 hover:bg-rose-100/70 border-2 border-rose-300 hover:border-rose-400'
                          : 'bg-white hover:bg-brand-50/60 border border-slate-200 hover:border-brand-300'
                      } rounded-2xl p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer transition-all shadow-2xs hover:shadow-md group active:scale-[0.995]`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap">
                          <span className={`font-bold text-base transition-colors ${isDebt ? 'text-rose-950 group-hover:text-rose-700' : 'text-slate-900 group-hover:text-brand-700'}`}>
                            {ord.tableNumber}
                          </span>
                          {ord.refunded ? (
                            <span className="text-[10px] font-bold bg-rose-100 text-rose-700 px-2 py-0.5 rounded-full">
                              {t('archive.refundedShort')}
                            </span>
                          ) : isDebt ? (
                            <span className="text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300 px-2 py-0.5 rounded-full flex items-center gap-1">
                              <Clock className="w-3 h-3 text-rose-600" />
                              <span>{t('payment.debt')}</span>
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full">
                              {t('archive.closed')}
                            </span>
                          )}
                          <span className="text-[11px] font-mono font-medium text-slate-500 bg-slate-100/80 border border-slate-200/70 px-1.5 py-0.5 rounded-md tabular-nums">
                            #{ord.id.slice(-6)}
                          </span>
                          {isDebt && (ord.debtCustomerName || ord.debtCustomerPhone) && (
                            <span className="text-xs font-bold text-rose-900 bg-rose-100/70 px-2 py-0.5 rounded-lg border border-rose-200 flex items-center gap-1">
                              <User className="w-3 h-3 text-rose-600" />
                              <span>{ord.debtCustomerName || t('archive.debtCustomerDefault')}</span>
                              {ord.debtCustomerPhone && <span className="text-rose-700 font-normal">({ord.debtCustomerPhone})</span>}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 font-medium flex items-center gap-2 sm:gap-2.5 flex-wrap">
                          {(ord.closedBy || ord.waiterName) && <span className="flex items-center gap-0.5"><User className="w-3 h-3" />{ord.closedBy || ord.waiterName}</span>}
                          <span className="flex items-center gap-0.5"><Utensils className="w-3 h-3" />{t('common.dishCount', { n: itemsCount })}</span>
                          <span>•</span>
                          <span className="font-semibold text-slate-700">
                            {isDebt ? (
                              <span className="flex items-center gap-0.5 text-rose-700 font-bold">
                                <Clock className="w-3 h-3 text-rose-600" /> {t('payment.debt')}
                              </span>
                            ) : ord.paymentMethod === 'karta' ? (
                              <span className="flex items-center gap-0.5"><CreditCard className="w-3 h-3" /> {t('common.card')}</span>
                            ) : ord.paymentMethod === 'aralash' ? (
                              <span className="flex items-center gap-0.5"><Shuffle className="w-3 h-3" /> {t('common.mixed')}</span>
                            ) : (
                              <span className="flex items-center gap-0.5"><Banknote className="w-3 h-3" /> {t('common.cash')}</span>
                            )}
                          </span>
                        </p>
                      </div>

                      <div className="text-left sm:text-right flex items-center justify-between sm:justify-end gap-3.5 border-t sm:border-t-0 border-slate-100 pt-2 sm:pt-0">
                        <div>
                          <p className={`font-bold text-base transition-colors ${isDebt ? 'text-rose-600 group-hover:text-rose-700' : 'text-slate-900 group-hover:text-brand-700'}`}>
                            {(isDebt ? remainingDebt : (ord.total || 0)).toLocaleString()} {t('common.currency')}
                          </p>
                          {isDebt ? (
                            <p className="text-[10px] font-bold text-rose-500 uppercase tracking-wider">
                              {paidSoFar > 0 ? t('archive.debtPaidBadge', { amount: paidSoFar.toLocaleString() }) : t('archive.debtRemainingBadge')}
                            </p>
                          ) : orderDate && (
                            <p className="text-xs font-medium text-slate-400 flex items-center justify-start sm:justify-end gap-1 mt-0.5">
                              <Calendar className="w-3 h-3" />
                              {formatDateClock(orderDate)}
                            </p>
                          )}
                        </div>
                        <ChevronRight className={`w-5 h-5 transition-colors ${isDebt ? 'text-rose-400 group-hover:text-rose-600' : 'text-slate-300 group-hover:text-brand-500'}`} />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Modal: Qarzni to'lash (qisman yoki to'liq) */}
        {showDebtPayModal && selectedArchiveOrder && (() => {
          const payments = Array.isArray(selectedArchiveOrder.debtPayments)
            ? selectedArchiveOrder.debtPayments
            : [];
          const paidSoFar = payments.reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0);
          const remainingDebt = Math.max(0, (selectedArchiveOrder.total || 0) - paidSoFar);

          return (
            <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 z-60 animate-fadeIn">
              <div onClick={(e) => e.stopPropagation()} className="bg-white rounded-3xl p-5 sm:p-6 max-w-md w-full shadow-2xl border border-slate-200 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="bg-emerald-100 text-emerald-700 p-2.5 rounded-2xl">
                      <Banknote className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-bold text-slate-900 text-base">{t('archive.payDebt')}</h4>
                      <p className="text-xs text-slate-500">
                        {selectedArchiveOrder.debtCustomerName || t('archive.debtCustomerDefault')} ({selectedArchiveOrder.tableNumber})
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setShowDebtPayModal(false)}
                    className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center font-bold text-lg cursor-pointer"
                  >
                    ×
                  </button>
                </div>

                <div className="bg-rose-50 border border-rose-200 p-3.5 rounded-2xl flex items-center justify-between">
                  <div>
                    <span className="text-xs font-semibold text-rose-800 block">{t('archive.debtPendingSummary')}</span>
                    {paidSoFar > 0 && (
                      <span className="text-[11px] text-emerald-700 font-medium">{t('archive.debtPaidAmount')} +{paidSoFar.toLocaleString()} {t('common.currency')}</span>
                    )}
                  </div>
                  <span className="text-lg font-black text-rose-700">{remainingDebt.toLocaleString()} {t('common.currency')}</span>
                </div>

                {/* To'lov summasi kiritish */}
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <label className="text-xs font-bold text-slate-700">{t('archive.debtPayAmountLabel', { currency: t('common.currency') })}</label>
                    <span className="text-[11px] text-slate-500 font-medium">{t('archive.debtPayAmountHint')}</span>
                  </div>
                  <input
                    type="number"
                    min="1"
                    max={remainingDebt}
                    value={payAmountInput}
                    onChange={(e) => setPayAmountInput(e.target.value)}
                    className="w-full h-11 px-3.5 bg-slate-50 border border-slate-200 rounded-xl text-base font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    placeholder={t('archive.debtPayEnterAmount')}
                    autoFocus
                  />
                  <div className="flex gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setPayAmountInput(String(remainingDebt))}
                      className="flex-1 py-1.5 px-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition-colors cursor-pointer"
                    >
                      {t('archive.debtPayFull', { amount: remainingDebt.toLocaleString() })}
                    </button>
                    {remainingDebt >= 20000 && (
                      <button
                        type="button"
                        onClick={() => setPayAmountInput(String(Math.round(remainingDebt / 2)))}
                        className="flex-1 py-1.5 px-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition-colors cursor-pointer"
                      >
                        {t('archive.debtPayHalf', { amount: Math.round(remainingDebt / 2).toLocaleString() })}
                      </button>
                    )}
                  </div>
                </div>

                {/* To'lov usuli: Naqd yoki Karta */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">{t('archive.debtPayMethod')}</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPayMethod('naqd')}
                      className={`py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        payMethod === 'naqd'
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      <Banknote className="w-4 h-4" /> {t('archive.debtPayCash')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPayMethod('karta')}
                      className={`py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        payMethod === 'karta'
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      <CreditCard className="w-4 h-4" /> {t('archive.debtPayCard')}
                    </button>
                  </div>
                </div>

                {/* Izoh */}
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">{t('archive.debtPayNote')}</label>
                  <input
                    type="text"
                    placeholder={t('archive.debtPayNotePlaceholder')}
                    value={payNoteInput}
                    onChange={(e) => setPayNoteInput(e.target.value)}
                    className="w-full h-10 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                {payError && (
                  <p className="text-xs text-rose-600 font-bold bg-rose-50 p-2.5 rounded-xl border border-rose-200">
                    {payError}
                  </p>
                )}

                <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
                  <button
                    disabled={isSubmittingPay}
                    onClick={handleConfirmDebtPayment}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 px-2 rounded-xl text-xs cursor-pointer shadow-md transition-all active:scale-98 disabled:opacity-50"
                  >
                    {isSubmittingPay ? t('archive.debtPaySubmitting') : t('archive.debtPayConfirm')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowDebtPayModal(false)}
                    className="bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold py-2.5 px-2 rounded-xl text-xs cursor-pointer transition-all active:scale-98"
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
};
