import React from 'react';
import {
  ShoppingBag,
  X,
  Send,
  CheckCircle2,
  Printer,
  Shuffle,
} from 'lucide-react';
import { CartItem } from '../types';
import { CartItemRow } from './CartItemRow';
import { KitchenItemRow } from './KitchenItemRow';
import { useT } from '../lib/i18n/LanguageProvider';
import type { PromoTerms } from '../lib/promo';
import { PromoCodeField } from './PromoCodeField';
import { groupCartByCourse, partitionCartForDispatch, type CourseNumber } from '../lib/courseDispatch';

interface POSCartSidebarProps {
  selectedTable: string;
  activeTableOrderItems: any[];
  cart: CartItem[];
  onRemoveKitchenItem: (index: number) => void;
  onUpdateQuantity: (lineId: string, delta: number) => void;
  onUpdateNote: (lineId: string, note: string) => void;
  enableCourses?: boolean;
  onUpdateCourse?: (lineId: string, course: CourseNumber) => void;
  subtotal: number;
  discountPercent: number;
  discountAmount: number;
  /** Stolning ochiq buyurtmasiga qo'llangan promo-kod. */
  promo: PromoTerms | null;
  canApplyPromo: boolean;
  onApplyPromo: (code: string) => Promise<string | null>;
  serviceFeePercent: number;
  serviceFee: number;
  grandTotal: number;
  onSendToKitchen: (targetCourse?: CourseNumber) => void;
  onCloseTable: () => void;
  onOpenReceiptPreview: () => void;
  onOpenTableMove: () => void;
  /* Telefonda savat pastdan chiquvchi panel bo'lib ochiladi — uni yopish uchun. */
  onCloseMobile?: () => void;
}

export const POSCartSidebar: React.FC<POSCartSidebarProps> = ({
  selectedTable,
  activeTableOrderItems,
  cart,
  onRemoveKitchenItem,
  onUpdateQuantity,
  onUpdateNote,
  enableCourses = false,
  onUpdateCourse,
  subtotal,
  discountPercent,
  discountAmount,
  promo,
  canApplyPromo,
  onApplyPromo,
  serviceFeePercent,
  serviceFee,
  grandTotal,
  onSendToKitchen,
  onCloseTable,
  onOpenReceiptPreview,
  onOpenTableMove,
  onCloseMobile,
}) => {
  const t = useT();
  const courseGroups = groupCartByCourse(cart);
  const nextDispatch = partitionCartForDispatch(cart);
  const showCourseUI =
    enableCourses || courseGroups.length > 1 || (courseGroups[0]?.course ?? 1) > 1;
  const sendButtonLabel =
    cart.length > 0 && (nextDispatch.remaining.length > 0 || nextDispatch.course > 1)
      ? t('cart.sendCourse', { n: nextDispatch.course })
      : t('cart.sendToKitchen');
  return (
    <div className="w-full lg:w-[435px] shrink-0 bg-white text-slate-900 rounded-t-3xl lg:rounded-2xl p-3.5 sm:p-5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))] lg:pb-5 flex flex-col shadow-[0_-8px_30px_rgba(15,23,42,0.25)] lg:shadow-md border border-slate-200 max-h-[88dvh] lg:max-h-none lg:h-[calc(100vh-120px)] overflow-hidden animate-slideUp lg:animate-none">
      {/* Drawer tutqichi — telefonda varaq pastdan chiqqanini bildiradi */}
      <div className="lg:hidden mx-auto mb-2.5 h-1.5 w-10 rounded-full bg-slate-300 shrink-0" />
      <div className="flex items-center justify-between gap-2 pb-3 sm:pb-4 border-b border-slate-200 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {onCloseMobile && (
            <button
              onClick={onCloseMobile}
              className="lg:hidden w-9 h-9 -ml-1 shrink-0 flex items-center justify-center rounded-xl bg-slate-100 text-slate-600 active:scale-95 transition-transform"
              title={t('common.close')}
            

              aria-label={t('common.close')}>
              <X className="w-5 h-5" />
            </button>
          )}
          <h2 className="font-bold text-sm text-slate-900 truncate">{t('cart.receipt')}</h2>
        </div>
        <span className="bg-brand-500 text-white text-xs font-bold px-2.5 py-1 rounded-xl shadow-xs shrink-0 tabular-nums">
          {selectedTable}
        </span>
      </div>

      {/* Cart Items List */}
      <div className="flex-1 overflow-y-auto min-h-0 py-3 space-y-3 pr-1.5">
        {activeTableOrderItems.length === 0 && cart.length === 0 ? (
          <div className="text-center py-16 text-slate-400">
            <ShoppingBag className="w-10 h-10 mx-auto opacity-30 mb-2" />
            <p className="text-xs font-medium">{t('cart.empty')}</p>
            <p className="text-[10px] text-slate-400 mt-1">{t('cart.emptyHint')}</p>
          </div>
        ) : (
          <>
            {/* Already Sent Items */}
            {activeTableOrderItems.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-[10px] font-bold text-brand-600 tracking-wider uppercase">
                    {t('cart.sentItems')}
                  </p>
                </div>
                {activeTableOrderItems.map((item: any, idx: number) => (
                  <KitchenItemRow
                    key={idx}
                    item={item}
                    index={idx}
                    onRemove={onRemoveKitchenItem}
                  />
                ))}
              </div>
            )}

            {/* New Draft Items */}
            {cart.length > 0 && (
              <div className="space-y-3 pt-1">
                {showCourseUI ? (
                  courseGroups.map((group) => {
                    const isNext = group.course === nextDispatch.course;
                    return (
                      <div key={group.course} className="space-y-2">
                        <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                          <span
                            className={`text-[10px] font-bold tracking-wider uppercase ${
                              isNext ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {isNext
                              ? t('cart.courseNow', { n: group.course })
                              : t('cart.courseHeld', { n: group.course })}
                          </span>
                          {courseGroups.length > 1 && (
                            <button
                              type="button"
                              onClick={() => onSendToKitchen(group.course)}
                              className="px-3.5 py-1.5 rounded-xl bg-brand-50 hover:bg-brand-100 active:scale-95 text-brand-700 border border-brand-300 text-xs font-extrabold cursor-pointer transition-all shrink-0 shadow-xs"
                            >
                              ▶ {t('cart.sendNowShort')}
                            </button>
                          )}
                        </div>
                        {group.items.map((item) => (
                          <CartItemRow
                            key={item.lineId}
                            item={item}
                            onUpdateQuantity={onUpdateQuantity}
                            onUpdateNote={onUpdateNote}
                            showCourseBadge
                            onUpdateCourse={onUpdateCourse}
                          />
                        ))}
                      </div>
                    );
                  })
                ) : (
                  <div className="space-y-2">
                    {activeTableOrderItems.length > 0 && (
                      <p className="text-[10px] font-bold text-slate-500 tracking-wider uppercase border-t border-slate-100 pt-2">
                        {t('cart.newItems')}
                      </p>
                    )}
                    {cart.map((item) => (
                      <CartItemRow
                        key={item.lineId}
                        item={item}
                        onUpdateQuantity={onUpdateQuantity}
                        onUpdateNote={onUpdateNote}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Calculations & Discounts */}
      <div className="pt-3 border-t border-slate-200 space-y-2 shrink-0">
        <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3 space-y-1.5">
          <div className="flex justify-between text-xs text-slate-500 font-medium">
            <span>{t('cart.itemsTotal')}</span>
            <span className="text-slate-900 font-semibold tabular-nums">{subtotal.toLocaleString()} {t('common.currency')}</span>
          </div>
          {discountAmount > 0 && (
            <div className="flex justify-between text-xs text-emerald-600 font-semibold">
              <span>{t('cart.discount', { code: promo?.code ?? `${discountPercent}%` })}</span>
              <span className="tabular-nums">-{discountAmount.toLocaleString()} {t('common.currency')}</span>
            </div>
          )}
          <div className="flex justify-between text-xs text-slate-500 font-medium">
            <span>{t('cart.serviceFee', { p: serviceFeePercent })}</span>
            <span className="text-slate-900 font-semibold tabular-nums">{serviceFee.toLocaleString()} {t('common.currency')}</span>
          </div>
        </div>

        <div className="flex items-end justify-between gap-2 px-1">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-500 pb-1">
            {t('common.totalUpper')}
          </span>
          <span className="text-xl sm:text-2xl font-extrabold tabular-nums tracking-tight text-slate-900">
            {grandTotal.toLocaleString()}
            <span className="text-xs font-bold text-slate-400 ml-1">{t('common.currency')}</span>
          </span>
        </div>

        <div className="space-y-2 pt-1">
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => onSendToKitchen()}
              disabled={cart.length === 0}
              className="bg-brand-500 hover:bg-brand-600 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold rounded-2xl text-[11px] uppercase tracking-wide transition-all shadow-xs active:scale-95 flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer h-13"
            >
              <Send className="w-4 h-4" />
              <span>{sendButtonLabel}</span>
            </button>

            <button
              onClick={() => onCloseTable()}
              disabled={activeTableOrderItems.length === 0 && cart.length === 0}
              className="bg-brand-500 hover:bg-brand-600 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold rounded-2xl text-[11px] uppercase tracking-wide transition-all shadow-xs active:scale-95 flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer h-13"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{t('cart.payAndClose')}</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onOpenReceiptPreview}
              disabled={activeTableOrderItems.length === 0 && cart.length === 0}
              className="flex-1 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 font-semibold py-2.5 rounded-xl text-xs flex items-center justify-center gap-1.5 border border-slate-200 transition-colors cursor-pointer active:scale-95"
            >
              <Printer className="w-4 h-4 text-slate-500" /> {t('cart.printReceipt')}
            </button>
            <button
              onClick={onOpenTableMove}
              disabled={activeTableOrderItems.length === 0}
              className="flex-1 bg-white hover:bg-slate-50 hover:border-brand-300 hover:text-brand-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 font-semibold py-2.5 rounded-xl text-xs flex items-center justify-center gap-1.5 border border-slate-200 transition-colors cursor-pointer active:scale-95"
            >
              <Shuffle className="w-4 h-4 text-slate-500" /> {t('cart.moveTable')}
            </button>
          </div>

          <PromoCodeField promo={promo} canApply={canApplyPromo} onApply={onApplyPromo} />
        </div>
      </div>
    </div>
  );
};
