import React from 'react';
import { PenLine } from 'lucide-react';
import { DBCategory, DBProduct, KitchenSlipData } from '../types';
import { useT } from '../lib/i18n/LanguageProvider';
import { TakeawayTag } from './TakeawayTag';
import { splitItemsByKitchenSection } from '../lib/kitchenRouting';

interface KitchenPrintAreaProps {
  data: KitchenSlipData | null;
  products?: DBProduct[];
  categories?: DBCategory[];
}

export const KitchenPrintArea: React.FC<KitchenPrintAreaProps> = ({
  data,
  products = [],
  categories = [],
}) => {
  const t = useT();
  if (!data) return null;

  const rawTable = String(data.tableNumber || '').trim();
  const cleanTable = rawTable.replace(/^stol\s*:?\s*/i, '');
  const tableLabel = cleanTable ? `${t('print.tableWord')} ${cleanTable}` : t('print.hall');

  const groups = splitItemsByKitchenSection(data.items, products, categories);

  return (
    <div id="kitchen-print-area" className="hidden print:block font-mono text-slate-900 space-y-6">
      {groups.map((group, gIdx) => {
        const heading = group.section || data.sectionTitle || '';
        return (
          <div
            key={`${heading || 'default'}-${gIdx}`}
            className={gIdx > 0 ? 'pt-4 border-t-2 border-dashed border-slate-900 break-before-page' : ''}
          >
            <div className="text-center border-b border-dashed border-slate-900 pb-2 space-y-1">
              <h4 className="font-bold text-base tracking-wider uppercase text-slate-900 print-text-dark">{t('print.kitchenTitle')}</h4>
              {heading && (
                <p className="text-lg font-black tracking-wider uppercase text-slate-900 print-text-dark">
                  === {heading} ===
                </p>
              )}
              {Number(data.slipNumber) > 0 && (
                <p className="text-3xl font-black text-slate-900 print-text-dark leading-none">№ {Number(data.slipNumber)}</p>
              )}
              <p className="text-xs text-slate-800 print-text-dark font-semibold">{tableLabel} • {data.time}</p>
              {data.waiterName && (
                <p className="text-xs text-slate-800 print-text-dark font-medium">{t('print.waiter')}: {data.waiterName}</p>
              )}
            </div>

            <div className="space-y-2 border-b border-dashed border-slate-900 py-2">
              {group.items.map((item: any, idx: number) => (
                <div key={idx} className="flex justify-between items-start text-xs border-b border-slate-200/80 pb-1 last:border-b-0">
                  <div className="min-w-0 pr-2">
                    <p className="font-bold text-sm text-slate-900 print-text-dark">
                      {item.name}
                      {/* Oshpaz uchun bu izohdan muhimroq: idishgami, tovoqqami. */}
                      <TakeawayTag item={item} className="ml-1.5" />
                    </p>
                    {(item.note || item.notes) && (
                      <p className="text-xs font-semibold text-amber-950 print-text-dark"><PenLine className="w-3 h-3 inline mr-0.5" />{t('print.note')}: {item.note || item.notes}</p>
                    )}
                  </div>
                  <span className="font-bold text-base text-slate-900 print-text-dark whitespace-nowrap">x{item.quantity}</span>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
};
