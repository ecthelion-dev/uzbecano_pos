import React, { useState } from 'react';
import { ArrowLeft, ArrowUpDown, Check, ChevronLeft, ChevronRight, GripVertical, ScanBarcode, Search, X } from 'lucide-react';
import { CategoryCard } from './CategoryCard';
import { ProductCard } from './ProductCard';
import { moveCategory } from '../lib/categoryOrder';
import type { DBCategory, DBProduct } from '../types';

export interface POSMenuViewProps {
  t: (key: any, options?: any) => string;
  selectedCategoryName: string | null;
  searchQuery: string;
  showMobileSearch: boolean;
  searchInputRef: React.RefObject<HTMLInputElement>;
  allCategories: DBCategory[];
  categoryCounts: Record<string, number>;
  displayedProducts: DBProduct[];
  onBackToCategories: () => void;
  onBackToTables: () => void;
  onSearchChange: (query: string) => void;
  onCloseSearch: () => void;
  onOpenMobileSearch: () => void;
  onSelectCategory: (categoryName: string) => void;
  onAddToCart: (product: DBProduct) => void;
  /** Tovar shtrix-kodini kamera bilan skanerlash oynasini ochadi. */
  onOpenBarcodeScanner: () => void;
  /** Kategoriyalar tartibini o'zgartirish (sudrash yoki strelkalar bilan). */
  onReorderCategories?: (ordered: DBCategory[]) => void;
}

export const POSMenuView: React.FC<POSMenuViewProps> = ({
  t,
  selectedCategoryName,
  searchQuery,
  showMobileSearch,
  searchInputRef,
  allCategories,
  categoryCounts,
  displayedProducts,
  onBackToCategories,
  onBackToTables,
  onSearchChange,
  onCloseSearch,
  onOpenMobileSearch,
  onSelectCategory,
  onAddToCart,
  onOpenBarcodeScanner,
  onReorderCategories,
}) => {
  const [isReordering, setIsReordering] = useState(false);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const onCategoriesGrid = !selectedCategoryName && !searchQuery;
  const canReorder = Boolean(onReorderCategories) && onCategoriesGrid && allCategories.length > 1;
  const sorting = isReordering && canReorder;

  const move = (from: number, to: number) => {
    if (!onReorderCategories || from === to || to < 0 || to >= allCategories.length) return;
    onReorderCategories(moveCategory(allCategories, from, to));
  };

  return (
    <div className="flex-1 flex flex-col gap-2.5 sm:gap-4 overflow-hidden min-h-0">
      <div className="p-0 sm:px-3.5 sm:py-2 sm:bg-white rounded-2xl border-0 sm:border sm:border-slate-200 sm:shadow-sm flex items-center justify-between gap-2 sm:gap-4 shrink-0">
        {/* Orqaga: telefonda faqat ikonka, qidiruv ochiqda esa yashirin */}
        {selectedCategoryName || searchQuery ? (
          <button
            onClick={onBackToCategories}
            title={t('menu.backToCategoriesTitle')}
            className={`${
              showMobileSearch ? 'hidden sm:flex' : 'flex'
            } items-center gap-2 text-xs font-bold text-slate-700 bg-white sm:bg-slate-100 hover:bg-slate-200 h-11 sm:h-9 w-11 sm:w-auto justify-center sm:justify-start sm:px-3.5 rounded-xl border border-slate-200 transition-all cursor-pointer shrink-0 active:scale-95`}
          >
            <ArrowLeft className="w-5 h-5 sm:w-4 sm:h-4 text-slate-600" />
            <span className="hidden sm:inline">{t('menu.backToCategories')}</span>
          </button>
        ) : (
          <button
            onClick={onBackToTables}
            title={t('menu.backToTablesTitle')}
            className={`${
              showMobileSearch ? 'hidden sm:flex' : 'flex'
            } items-center gap-2 text-xs font-bold text-slate-700 bg-white hover:bg-slate-50 hover:border-brand-300 hover:text-brand-700 h-11 sm:h-9 w-11 sm:w-auto justify-center sm:justify-start sm:px-3.5 rounded-xl border border-slate-200 transition-all cursor-pointer shrink-0 active:scale-95`}
          >
            <ArrowLeft className="w-5 h-5 sm:w-4 sm:h-4 text-slate-500" />
            <span className="hidden sm:inline">{t('menu.backToTables')}</span>
          </button>
        )}

        {/* Qidiruv maydoni: telefonda ikonka bosilgandagina ochiladi */}
        <div
          className={`${showMobileSearch ? 'flex' : 'hidden'} sm:flex items-center gap-2 flex-1 sm:flex-none min-w-0`}
        >
          <div className="relative flex-1 sm:w-72 sm:flex-none min-w-0">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              ref={searchInputRef}
              type="text"
              placeholder={t('menu.searchPlaceholder')}
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              className="w-full bg-white sm:bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 h-11 sm:h-9 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100 focus:bg-white transition-all"
            />
          </div>
          <button
            onClick={onCloseSearch}
            title={t('menu.closeSearch')}
            className="sm:hidden w-11 h-11 shrink-0 flex items-center justify-center rounded-xl bg-white text-slate-600 border border-slate-200 shadow-2xs active:scale-95 transition-transform"
          

            aria-label={t('menu.closeSearch')}>
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Telefonda qidiruvni ochuvchi ikonka */}
        {!showMobileSearch && (
          <button
            onClick={onOpenMobileSearch}
            title={t('common.search')}
            className="sm:hidden w-11 h-11 shrink-0 flex items-center justify-center rounded-xl bg-white text-slate-600 border border-slate-200 shadow-2xs active:scale-95 transition-transform"
          

            aria-label={t('common.search')}>
            <Search className="w-5 h-5" />
          </button>
        )}

        <div className={`${showMobileSearch ? 'hidden sm:flex' : 'flex'} items-center gap-2 shrink-0`}>
          {/* Kategoriyalarni qo'lda tartiblash (sudrash + strelkalar) */}
          {canReorder && (
            <button
              type="button"
              onClick={() => {
                setIsReordering((prev) => !prev);
                setDraggingIndex(null);
              }}
              title={sorting ? t('menu.sortDone') : t('menu.sortCategories')}
              aria-label={sorting ? t('menu.sortDone') : t('menu.sortCategories')}
              className={`flex items-center justify-center gap-1.5 w-11 h-11 sm:h-9 sm:w-auto sm:px-3.5 shrink-0 rounded-xl border shadow-2xs active:scale-95 transition-all cursor-pointer ${
                sorting
                  ? 'bg-brand-500 text-white border-brand-500 hover:bg-brand-600'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-brand-700'
              }`}
            >
              {sorting ? <Check className="w-4 h-4" /> : <ArrowUpDown className="w-4 h-4" />}
              <span className="hidden sm:inline text-xs font-bold">
                {sorting ? t('menu.sortDone') : t('menu.sortCategories')}
              </span>
            </button>
          )}

          {/* Qadoqlangan tovarni shtrix-kod bilan topish: kamera oynasini ochadi */}
          <button
            type="button"
            onClick={onOpenBarcodeScanner}
            title={t('menu.scanBarcode')}
            aria-label={t('menu.scanBarcode')}
            className="flex items-center justify-center gap-2 w-11 h-11 sm:h-9 sm:w-auto sm:px-3.5 shrink-0 rounded-xl bg-white text-slate-600 border border-slate-200 shadow-2xs hover:bg-slate-50 hover:text-brand-700 active:scale-95 transition-all cursor-pointer"
          >
            <ScanBarcode className="w-5 h-5 sm:w-4 sm:h-4" />
            <span className="hidden sm:inline text-xs font-bold">{t('menu.scanBarcode')}</span>
          </button>
        </div>
      </div>

      {/* Dynamic Categories / Products Grid */}
      {onCategoriesGrid ? (
        /* STEP 1: Categories View */
        <div className="flex-1 overflow-y-auto pr-1 pt-2.5 p-1 pb-[calc(9.5rem+env(safe-area-inset-bottom))] lg:pb-1 min-h-0">
          {allCategories.length === 0 ? (
            <div className="bg-white rounded-2xl p-12 text-center border border-slate-200">
              <p className="text-slate-400 text-sm font-medium">{t('toast.noMenu')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-2.5 sm:gap-3.5">
              {allCategories.map((cat, idx) => (
                <div
                  key={cat.id || cat.name}
                  draggable={sorting}
                  onDragStart={(e) => {
                    if (!sorting) return;
                    setDraggingIndex(idx);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={(e) => {
                    if (!sorting) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                  }}
                  onDrop={(e) => {
                    if (!sorting) return;
                    e.preventDefault();
                    if (draggingIndex !== null) move(draggingIndex, idx);
                    setDraggingIndex(null);
                  }}
                  onDragEnd={() => setDraggingIndex(null)}
                  className={`relative rounded-2xl transition-all ${
                    sorting ? 'ring-2 ring-brand-400/70 cursor-grab active:cursor-grabbing' : ''
                  } ${draggingIndex === idx ? 'opacity-40 scale-95' : ''}`}
                >
                  <CategoryCard
                    category={cat}
                    count={categoryCounts[cat.name] || 0}
                    onSelect={sorting ? () => {} : onSelectCategory}
                  />
                  {sorting && (
                    <div className="absolute top-2 left-2 z-20 flex items-center gap-1 bg-white/95 backdrop-blur-xs rounded-xl p-1 shadow-md border border-slate-200">
                      <GripVertical className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); move(idx, idx - 1); }}
                        disabled={idx === 0}
                        title={t('menu.moveLeft')}
                        aria-label={t('menu.moveLeft')}
                        className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-brand-500 hover:text-white disabled:opacity-30 disabled:hover:bg-slate-100 disabled:hover:text-slate-700 text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); move(idx, idx + 1); }}
                        disabled={idx === allCategories.length - 1}
                        title={t('menu.moveRight')}
                        aria-label={t('menu.moveRight')}
                        className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-brand-500 hover:text-white disabled:opacity-30 disabled:hover:bg-slate-100 disabled:hover:text-slate-700 text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* STEP 2: Products View */
        <div className="flex-1 overflow-y-auto pr-1 pb-[calc(9.5rem+env(safe-area-inset-bottom))] lg:pb-0 min-h-0">
          {selectedCategoryName && (
            /* Zona sarlavhasi (STOLLAR sahifasi) bilan bir xil til: nom,
               son va o'ngga cho'zilgan ingichka chiziq. */
            <div className="flex items-center gap-2.5 mb-3 px-1">
              <h3 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 truncate">
                {selectedCategoryName}
              </h3>
              <span className="text-[11px] sm:text-xs font-semibold text-slate-400 tabular-nums shrink-0">
                {displayedProducts.length}
              </span>
              <span className="flex-1 h-px bg-slate-200/80" aria-hidden="true" />
            </div>
          )}

          {displayedProducts.length === 0 ? (
            <div className="bg-white rounded-2xl p-12 text-center border border-slate-200">
              <p className="text-slate-400 text-sm font-medium">{t('menu.noProducts')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-2.5 sm:gap-3.5">
              {displayedProducts.map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  onAddToCart={onAddToCart}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
