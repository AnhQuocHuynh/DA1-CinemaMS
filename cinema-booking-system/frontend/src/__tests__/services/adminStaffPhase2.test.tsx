import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import apiClient from '../../lib/apiClient';
import { adminService } from '../../services/adminService';
import { eventService } from '../../services/eventService';
import { rentalService } from '../../services/rentalService';
import { StaffDashboard } from '../../pages/staff/StaffDashboard';
import { TicketLookup } from '../../pages/staff/TicketLookup';
import { StaffValidationStats } from '../../types/staff';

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
    t: (_key: string, optionsOrDefault?: string | { delta?: string; count?: number; defaultValue?: string }) => {
      if (typeof optionsOrDefault === 'string') return optionsOrDefault;
      if (optionsOrDefault?.defaultValue) {
        return optionsOrDefault.defaultValue
          .replace('{{delta}}', String(optionsOrDefault.delta ?? ''))
          .replace('{{count}}', String(optionsOrDefault.count ?? ''));
      }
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

describe('Phase 2 Slice 2A Admin & Staff wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('adminService movie booking counts', () => {
    it('normalizes numeric and string values from /admin/dashboard/movie-booking-counts', async () => {
      (apiClient.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            '1': 18,
            '2': '42',
            '3': null,
          },
        },
      });

      const counts = await adminService.getMovieBookingCounts();
      expect(apiClient.get).toHaveBeenCalledWith('/admin/dashboard/movie-booking-counts');
      expect(counts).toEqual({
        '1': 18,
        '2': 42,
        '3': 0,
      });
    });

    it('merges real booking counts into getMovieManagement and defaults uncounted movies to 0', async () => {
      (apiClient.get as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
        if (url === '/movies/all') {
          return Promise.resolve({
            data: {
              success: true,
              data: [
                { id: 10, title: 'Dune: Part Two', active: true },
                { id: 11, title: 'Blade Runner', active: false },
              ],
            },
          });
        }
        if (url === '/admin/dashboard/movie-booking-counts') {
          return Promise.resolve({
            data: {
              success: true,
              data: { '10': 27 },
            },
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      const movies = await adminService.getMovieManagement();
      expect(movies).toEqual([
        { id: 10, title: 'Dune: Part Two', status: 'active', bookings: 27 },
        { id: 11, title: 'Blade Runner', status: 'inactive', bookings: 0 },
      ]);
    });

    it('falls back to 0 bookings when movie-booking-counts fails', async () => {
      (apiClient.get as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
        if (url === '/movies/all') {
          return Promise.resolve({
            data: {
              success: true,
              data: [{ id: 10, title: 'Dune: Part Two', active: true }],
            },
          });
        }
        return Promise.reject(new Error('analytics-service unavailable'));
      });

      const movies = await adminService.getMovieManagement();
      expect(movies).toEqual([{ id: 10, title: 'Dune: Part Two', status: 'active', bookings: 0 }]);
    });
  });

  describe('StaffDashboard yesterday deltas', () => {
    it('renders positive, negative, and zero deltas without hardcoded +5 or +12 literals', () => {
      const positiveAndNegative = renderToStaticMarkup(
        <MemoryRouter>
          <StaffDashboard
            initialDashboardData={{
              todayBookings: 8,
              totalTicketsSold: 14,
              peakHour: '19:00 - 20:00',
              bookingsDelta: 3,
              ticketsDelta: -2,
            }}
          />
        </MemoryRouter>
      );
      expect(positiveAndNegative).toContain('+3 from yesterday');
      expect(positiveAndNegative).toContain('-2 from yesterday');
      expect(positiveAndNegative).toContain('text-success');
      expect(positiveAndNegative).toContain('text-error');
      expect(positiveAndNegative).not.toContain('+5 from yesterday');
      expect(positiveAndNegative).not.toContain('+12 from yesterday');

      const zeroDelta = renderToStaticMarkup(
        <MemoryRouter>
          <StaffDashboard
            initialDashboardData={{
              todayBookings: 4,
              totalTicketsSold: 4,
              peakHour: '18:00 - 19:00',
              bookingsDelta: 0,
              ticketsDelta: 0,
            }}
          />
        </MemoryRouter>
      );
      expect(zeroDelta).toContain('0 from yesterday');
      expect(zeroDelta).toContain('text-on-surface-variant');
    });
  });

  describe('TicketLookup validated delta percentage', () => {
    const renderWithStats = (stats: StaffValidationStats) => {
      mockUseStaffValidation.mockReturnValue({
        stats,
        bookings: [],
        isLoading: false,
        reload: vi.fn(),
      });
      return renderToStaticMarkup(
        <MemoryRouter>
          <TicketLookup />
        </MemoryRouter>
      );
    };

    it('renders real positive, negative, and zero validatedDeltaPercent instead of hardcoded +12%', () => {
      const positiveHtml = renderWithStats({
        totalValidated: 15,
        pendingCheckIns: 3,
        totalBookings: 10,
        validatorsOnline: 1,
        validatedDelta: 3,
        validatedDeltaPercent: 25,
      });
      expect(positiveHtml).toContain('+25%');
      expect(positiveHtml).not.toContain('+12%');

      const negativeHtml = renderWithStats({
        totalValidated: 6,
        pendingCheckIns: 2,
        totalBookings: 8,
        validatorsOnline: 1,
        validatedDelta: -1,
        validatedDeltaPercent: -14,
      });
      expect(negativeHtml).toContain('-14%');
      expect(negativeHtml).toContain('text-error');

      const zeroHtml = renderWithStats({
        totalValidated: 0,
        pendingCheckIns: 0,
        totalBookings: 0,
        validatorsOnline: 1,
        validatedDelta: 0,
        validatedDeltaPercent: 0,
      });
      expect(zeroHtml).toContain('>0%<');
    });
  });

  describe('Phase 2 Slice 2B CRUD wiring', () => {
    it('adminService.getVouchers preserves raw edit fields and updateVoucher calls PUT /vouchers/{id}', async () => {
      (apiClient.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        data: [
          {
            id: 5,
            code: 'VIP25',
            discountType: 'PERCENTAGE',
            discountValue: 25,
            maxDiscountAmount: 100000,
            validFrom: '2026-12-01T00:00:00',
            validUntil: '2026-12-31T23:59:00',
            usedCount: 2,
            usageLimit: 50,
            active: true,
          },
        ],
      });

      const vouchers = await adminService.getVouchers();
      expect(vouchers[0]).toMatchObject({
        id: '5',
        code: 'VIP25',
        discountType: 'PERCENTAGE',
        discountValue: 25,
        maxDiscountAmount: 100000,
        validFrom: '2026-12-01T00:00:00',
        validUntil: '2026-12-31T23:59:00',
        usageUsed: 2,
        usageLimit: 50,
        status: 'active',
      });

      (apiClient.put as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        data: { id: 5, code: 'VIP30', active: false },
      });
      const updated = await adminService.updateVoucher('5', { code: 'VIP30', active: false });
      expect(apiClient.put).toHaveBeenCalledWith('/vouchers/5', { code: 'VIP30', active: false });
      expect(updated).toEqual({ id: 5, code: 'VIP30', active: false });
    });

    it('eventService.updateEvent calls PUT /events/{id}', async () => {
      (apiClient.put as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        data: {
          success: true,
          data: { id: 9, name: 'Jazz Gala', active: true },
        },
      });

      const res = await eventService.updateEvent(9, { name: 'Jazz Gala', venue: 'Hall 1', active: true });
      expect(apiClient.put).toHaveBeenCalledWith('/events/9', { name: 'Jazz Gala', venue: 'Hall 1', active: true });
      expect(res.name).toBe('Jazz Gala');
    });

    it('adminService.deleteUser calls DELETE /users/{id}', async () => {
      (apiClient.delete as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: undefined });

      await adminService.deleteUser(42);
      expect(apiClient.delete).toHaveBeenCalledWith('/users/42');
    });
  });

  describe('Phase 2 Slice 2C wiring', () => {
    it('rentalService.getRoomRates normalizes defaultPricePerHour and rates', async () => {
      (apiClient.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            defaultPricePerHour: '150000.00',
            rates: [
              { roomId: '1', pricePerHour: '250000', active: true },
              { roomId: 2, pricePerHour: 180000, active: false },
            ],
          },
        },
      });

      const result = await rentalService.getRoomRates();
      expect(apiClient.get).toHaveBeenCalledWith('/rentals/rates');
      expect(result).toEqual({
        defaultPricePerHour: 150000,
        rates: [
          { roomId: 1, pricePerHour: 250000, active: true },
          { roomId: 2, pricePerHour: 180000, active: false },
        ],
      });
    });

    it('rentalService.search preserves customerName and customerEmail on RentalView', async () => {
      (apiClient.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        data: {
          success: true,
          data: [
            {
              id: 12,
              userId: 7,
              cinemaId: 1,
              roomId: 3,
              movieId: null,
              startTime: '2026-12-07T10:00:00',
              endTime: '2026-12-07T12:00:00',
              pricePerHour: '200000',
              totalAmount: '400000',
              status: 'CONFIRMED',
              customerName: 'Nguyen Van A',
              customerEmail: 'a@cinema.vn',
            },
          ],
        },
      });

      const list = await rentalService.search();
      expect(list).toHaveLength(1);
      expect(list[0].customerName).toBe('Nguyen Van A');
      expect(list[0].customerEmail).toBe('a@cinema.vn');
    });

    it('adminService.getSystemHealth normalizes /health response and returns null on error', async () => {
      (apiClient.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        data: {
          status: 'Degraded',
          services: {
            showtime: 'Healthy',
            facility: 'Healthy',
            payment: 'Unhealthy',
          },
        },
      });

      const health = await adminService.getSystemHealth();
      expect(apiClient.get).toHaveBeenCalledWith('/health');
      expect(health).toEqual({
        status: 'Degraded',
        services: {
          showtime: 'Healthy',
          facility: 'Healthy',
          payment: 'Unhealthy',
        },
      });

      (apiClient.get as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('gateway down'));
      const failed = await adminService.getSystemHealth();
      expect(failed).toBeNull();
    });
  });
});
