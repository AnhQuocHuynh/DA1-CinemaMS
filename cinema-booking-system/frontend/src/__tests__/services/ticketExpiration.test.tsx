import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import apiClient from '../../lib/apiClient';
import { staffService } from '../../services/staffService';
import { TicketLookup } from '../../pages/staff/TicketLookup';
import enTranslation from '../../../public/locales/en/translation.json';
import viTranslation from '../../../public/locales/vi/translation.json';

const mockUseStaffValidation = vi.fn();

vi.mock('../../lib/apiClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, optionsOrDefault?: string | { defaultValue?: string }) => {
      if (typeof optionsOrDefault === 'string') return optionsOrDefault;
      if (optionsOrDefault?.defaultValue) return optionsOrDefault.defaultValue;
      return _key;
    },
    i18n: { language: 'en', changeLanguage: vi.fn() },
  }),
}));

vi.mock('../../components/staff/StaffLayout', () => ({
  StaffLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="staff-layout">{children}</div>,
}));

vi.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({ addToast: vi.fn() }),
}));

vi.mock('../../hooks/useStaffValidation', () => ({
  useStaffValidation: () => mockUseStaffValidation(),
}));

describe('Ticket expiration & staff validation UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('staffService.lookupTicket', () => {
    it('maps EXPIRED, REFUNDED, CHECKED_IN, and VALID statuses accurately', async () => {
      (apiClient.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({
          data: { orderId: 26, ticketCode: 'TK-EXP26', displayTitle: 'Past Movie', status: 'EXPIRED' },
        })
        .mockResolvedValueOnce({
          data: { orderId: 27, ticketCode: 'TK-REF27', displayTitle: 'Refunded Movie', status: 'REFUNDED' },
        })
        .mockResolvedValueOnce({
          data: { orderId: 28, ticketCode: 'TK-CHK28', displayTitle: 'Checked Movie', status: 'CHECKED_IN' },
        })
        .mockResolvedValueOnce({
          data: { orderId: 29, ticketCode: 'TK-VAL29', displayTitle: 'Valid Movie', status: 'VALID' },
        });

      expect((await staffService.lookupTicket('TK-EXP26')).status).toBe('expired');
      expect((await staffService.lookupTicket('TK-REF27')).status).toBe('cancelled');
      expect((await staffService.lookupTicket('TK-CHK28')).status).toBe('validated');
      expect((await staffService.lookupTicket('TK-VAL29')).status).toBe('pending');
    });
  });

  describe('TicketLookup', () => {
    it('renders Expired filter tab, muted expired badge, and disables Check-in for expired bookings', () => {
      mockUseStaffValidation.mockReturnValue({
        stats: {
          totalValidated: 1,
          pendingCheckIns: 0,
          expiredTickets: 2,
          totalBookings: 2,
          validatorsOnline: 1,
          validatedDelta: 0,
          validatedDeltaPercent: 0,
        },
        bookings: [
          {
            id: '#BK-26',
            customerName: 'Past Guest',
            movieTitle: 'Archived Screening',
            showtime: '25/10/2026 20:00',
            status: 'expired',
          },
        ],
        isLoading: false,
        reload: vi.fn(),
      });

      const html = renderToStaticMarkup(
        <MemoryRouter>
          <TicketLookup />
        </MemoryRouter>
      );

      expect(html).toContain('Expired');
      expect(html).toContain('#BK-26');
      expect(html).toContain('bg-surface-container text-on-surface-variant border border-outline-variant/40');
      expect(html).not.toContain('bg-success-container text-on-success-container');
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="Check-in"/);
    });
  });

  describe('Locale parity for ticket expiration keys', () => {
    it('defines EN and VI keys for expired tickets and staff validation statuses', () => {
      expect(enTranslation.userDashboard.status.EXPIRED).toBeTruthy();
      expect(viTranslation.userDashboard.status.EXPIRED).toBeTruthy();
      expect(enTranslation.ticketInfo.expiredNotice).toBeTruthy();
      expect(viTranslation.ticketInfo.expiredNotice).toBeTruthy();
      expect(enTranslation.staffTicketLookup.filterExpired).toBeTruthy();
      expect(viTranslation.staffTicketLookup.filterExpired).toBeTruthy();
      expect(enTranslation.staffTicketLookup.noValidTicketsToCheckIn).toBeTruthy();
      expect(viTranslation.staffTicketLookup.noValidTicketsToCheckIn).toBeTruthy();
      expect(enTranslation.staffTicketLookup.status).toEqual({
        pending: 'Pending',
        validated: 'Validated',
        expired: 'Expired',
        cancelled: 'Cancelled',
      });
      expect(viTranslation.staffTicketLookup.status).toEqual({
        pending: 'Chờ check-in',
        validated: 'Đã check-in',
        expired: 'Hết hạn',
        cancelled: 'Đã hủy',
      });
    });
  });
});
