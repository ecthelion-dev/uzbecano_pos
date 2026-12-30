import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ArchivePeriodPrintArea } from './ArchivePeriodPrintArea';
import { LanguageProvider } from '../lib/i18n/LanguageProvider';
import { translate } from '../lib/i18n/translate';
import type { DBOrder } from '../types';

const chek = (id: string, over: Partial<DBOrder>): DBOrder => ({
  id,
  tableNumber: 'Stol 04',
  status: 'served',
  paymentMethod: 'naqd',
  subtotal: 100_000,
  serviceFee: 10_000,
  total: 110_000,
  items: [{ id: 'i1', name: 'Osh', price: 100_000, quantity: 1 }],
  ...over,
});

describe('ArchivePeriodPrintArea', () => {
  /*
   * Regressiya: hisobot `discountAmount` ni o'qirdi, server esa `discount`
   * yuboradi — "Chegirmalar" qatori doim 0 bosilardi.
   */
  it('chegirmalar serverdagi `discount` dan yig‘iladi, qaytarilgan chek kirmaydi', () => {
    render(
      <LanguageProvider>
        <ArchivePeriodPrintArea
          data={{
            orders: [
              chek('o1', { discount: 20_000, total: 90_000 }),
              chek('o2', { discount: 5_000, total: 105_000 }),
              chek('o3', { discount: 7_000, total: 103_000, refunded: true }),
              chek('o4', {}),
            ],
            from: null,
            to: null,
            printedBy: 'Ravshan',
          }}
          cafeName="Test"
          cafeLogo=""
        />
      </LanguageProvider>,
    );

    const row = screen.getByText(translate('uz', 'print.discounts')).parentElement!;
    expect(row.textContent).toContain((25_000).toLocaleString());
  });
});
