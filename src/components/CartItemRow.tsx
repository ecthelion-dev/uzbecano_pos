import React from 'react';
import { Minus, Plus } from 'lucide-react';
import { CartItem } from '../types';
import { useT } from '../lib/i18n/LanguageProvider';
import { TakeawayTag } from './TakeawayTag';
import { itemCourse, nextCourse, type CourseNumber } from '../lib/courseDispatch';

interface CartItemRowProps {
  item: CartItem;
  onUpdateQuantity: (lineId: string, delta: number) => void;
  onUpdateNote: (lineId: string, note: string) => void;
  showCourseBadge?: boolean;
  onUpdateCourse?: (lineId: string, course: CourseNumber) => void;
}

const COURSE_STYLE: Record<CourseNumber, string> = {
  1: 'bg-emerald-100 text-emerald-800 border-emerald-200 hover:bg-emerald-200',
  2: 'bg-amber-100 text-amber-800 border-amber-200 hover:bg-amber-200',
  3: 'bg-violet-100 text-violet-800 border-violet-200 hover:bg-violet-200',
};

export const CartItemRow: React.FC<CartItemRowProps> = React.memo(({
  item,
  onUpdateQuantity,
  onUpdateNote,
  showCourseBadge = false,
  onUpdateCourse,
}) => {
  const t = useT();
  const course = itemCourse(item);
  return (
    <div className="bg-brand-50/60 p-2.5 rounded-2xl border border-brand-200/70 space-y-1.5">
      <div className="flex justify-between items-center">
        <div className="flex-1 pr-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="font-semibold text-xs text-slate-900">
              {item.product.name}
              {/* Kassir tasdiqlashdan oldin tekshira olishi uchun. */}
              <TakeawayTag item={item} className="ml-1.5" />
            </p>
            {showCourseBadge && onUpdateCourse && (
              <button
                type="button"
                onClick={() => onUpdateCourse(item.lineId, nextCourse(course))}
                className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold leading-none transition-colors cursor-pointer ${COURSE_STYLE[course]}`}
              >
                {t('cart.courseBadge', { n: course })}
              </button>
            )}
          </div>
          <p className="text-[11px] text-brand-600 font-semibold tabular-nums mt-0.5">
            {((Number(item.product.price) || 0) * (Number(item.quantity) || 1)).toLocaleString()} {t('common.currency')}
          </p>
        </div>
        <div className="flex items-center gap-2 bg-white rounded-xl p-1 border border-slate-200 shadow-xs shrink-0">
          <button
            onClick={() => onUpdateQuantity(item.lineId, -1)}
            className="w-8 h-8 rounded-lg bg-white text-slate-700 hover:bg-rose-500 hover:text-white active:scale-90 flex items-center justify-center font-semibold transition-all shadow-xs cursor-pointer"
          >
            <Minus className="w-4 h-4 stroke-[2.5]" />
          </button>
          <span className="text-sm font-bold w-5 text-center text-slate-900 tabular-nums">{item.quantity}</span>
          <button
            onClick={() => onUpdateQuantity(item.lineId, 1)}
            className="w-8 h-8 rounded-lg bg-white text-slate-700 hover:bg-brand-500 hover:text-white active:scale-90 flex items-center justify-center font-semibold transition-all shadow-xs cursor-pointer"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
          </button>
        </div>
      </div>
      <input
        type="text"
        /* Sarlavhalardan ajralib turmasin: kichik va oddiy shrift. data-compact
           bu maydonni telefondagi 16px qoidasidan chiqaradi. */
        data-compact
        placeholder={t('cart.kitchenNote')}
        value={item.note || ''}
        onChange={(e) => onUpdateNote(item.lineId, e.target.value)}
        className="w-full text-[11px] font-normal text-slate-700 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 placeholder-slate-400 focus:outline-none focus:border-brand-400 transition-all"
      />
    </div>
  );
});
