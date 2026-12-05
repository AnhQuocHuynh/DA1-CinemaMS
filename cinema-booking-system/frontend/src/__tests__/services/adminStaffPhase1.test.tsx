import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import apiClient from '../../lib/apiClient';
import { staffService } from '../../services/staffService';
import { adminService } from '../../services/adminService';
import { AdminTopBar } from '../../components/admin/AdminTopBar';
import { formatVND } from '../../utils/formatters';

vi.mock('../../lib/apiClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

describe('Phase 1 Admin & Staff wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('staffService.lookupTicket', () => {
    it('preserves TK- ticketCode as id and maps VALID / CHECKED_IN / CANCELLED statuses', async () => {
      (apiClient.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({
          data: {
            orderId: 101,
            ticketCode: 'TK-ABC123',
            displayTitle: 'Dune: Part Two',
            seatLabel: 'A12',
            startTime: '2026-11-24T19:30:00',
            status: 'VALID',
            userId: 7,
          },
        })
        .mockResolvedValueOnce({
          data: {
            orderId: 102,
            ticketCode: 'TK-DEF456',
            movieTitle: 'Inception',
            seatLabel: 'B4',
            status: 'CHECKED_IN',
          },
        })
        .mockResolvedValueOnce({
          data: {
            orderId: 103,
            ticketCode: 'TK-GHI789',
            eventTitle: 'Jazz Night',
            status: 'CANCELLED',
          },
        });

      const pending = await staffService.lookupTicket(' tk-abc123 ');
      expect(apiClient.get).toHaveBeenNthCalledWith(1, '/tickets/code/tk-abc123');
      expect(pending.id).toBe('TK-ABC123');
      expect(pending.orderId).toBe(101);
      expect(pending.seatLabel).toBe('A12');
      expect(pending.status).toBe('pending');
      expect(pending.movieTitle).toContain('Seat A12');
      expect(pending.customerName).toContain('#BK-101');

      const validated = await staffService.lookupTicket('TK-DEF456');
      expect(validated.id).toBe('TK-DEF456');
      expect(validated.status).toBe('validated');

      const cancelled = await staffService.lookupTicket('TK-GHI789');
      expect(cancelled.id).toBe('TK-GHI789');
      expect(cancelled.status).toBe('cancelled');
    });
  });

  describe('staffService.scanTicket', () => {
    it('returns backend seatLabel and seatTypeName on check-in', async () => {
      (apiClient.post as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        data: {
          ticketCode: 'TK-999',
          seatLabel: 'C8',
          seatTypeName: 'VIP',
          status: 'CHECKED_IN',
        },
      });

      const res = await staffService.scanTicket('TK-999');
      expect(apiClient.post).toHaveBeenCalledWith('/tickets/check-in', { ticketCode: 'TK-999' });
      expect(res).toEqual({
        status: 'valid',
        seatLabel: 'C8',
        ticketType: 'VIP',
      });
    });
  });

  describe('adminService', () => {
    it('passes page and pageSize to /users and preserves totalCount without fake lastActivity', async () => {
      (apiClient.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            items: [
              {
                id: 11,
                keycloakId: 'kc-11',
                email: 'staff@cinema.vn',
                fullName: 'Nguyen Staff',
                active: true,
                roles: ['STAFF'],
                cinemaId: 2,
              },
            ],
            totalCount: 42,
            page: 2,
            pageSize: 20,
          },
        },
      });

      const res = await adminService.getUserPermissions(2, 20);
      expect(apiClient.get).toHaveBeenCalledWith('/users', { params: { page: 2, pageSize: 20 } });
      expect(res.totalCount).toBe(42);
      expect(res.page).toBe(2);
      expect(res.pageSize).toBe(20);
      expect(res.items[0]).toMatchObject({
        id: '11',
        name: 'Nguyen Staff',
        status: 'active',
        cinemaId: 2,
        roles: { customer: false, staff: true, admin: false },
      });
      expect(res.items[0].lastActivity).toBeUndefined();
    });

    it('formats FIXED_AMOUNT vouchers in VND and PERCENTAGE in % OFF', async () => {
      (apiClient.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        data: [
          { id: 1, code: 'FLAT50K', discountType: 'FIXED_AMOUNT', discountValue: 50000, usedCount: 3, usageLimit: null, active: true },
          { id: 2, code: 'PCT20', discountType: 'PERCENTAGE', discountValue: 20, usedCount: 1, usageLimit: 10, active: false },
        ],
      });

      const vouchers = await adminService.getVouchers();
      expect(vouchers[0].discount).toBe(`${formatVND(50000)} OFF`);
      expect(vouchers[0].usageLimit).toBeNull();
      expect(vouchers[1].discount).toBe('20% OFF');
      expect(vouchers[1].status).toBe('inactive');
    });

    it('forwards custom limit to /admin/dashboard/live-sales', async () => {
      (apiClient.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        data: { success: true, data: [{ id: '1', movieTitle: 'Dune', screen: 'Hall 1', tickets: 2, amount: 200000 }] },
      });

      const sales = await adminService.getLiveSales(20);
      expect(apiClient.get).toHaveBeenCalledWith('/admin/dashboard/live-sales?limit=20');
      expect(sales).toHaveLength(1);
    });
  });

  describe('AdminTopBar', () => {
    it('renders title and navLinks, omits unwired search input by default, and renders controlled input when onSearchChange is provided', () => {
      const withoutSearch = renderToStaticMarkup(
        <MemoryRouter>
          <AdminTopBar
            title="Admin Console"
            navLinks={[{ label: 'Analytics', to: '/admin/dashboard' }]}
            searchPlaceholder="Unused placeholder"
          />
        </MemoryRouter>
      );
      expect(withoutSearch).toContain('Admin Console');
      expect(withoutSearch).toContain('Analytics');
      expect(withoutSearch).not.toContain('<input');

      const withSearch = renderToStaticMarkup(
        <MemoryRouter>
          <AdminTopBar
            title="Admin Console"
            searchValue="dune"
            onSearchChange={() => {}}
            searchPlaceholder="Search movies"
          />
        </MemoryRouter>
      );
      expect(withSearch).toContain('<input');
      expect(withSearch).toContain('value="dune"');
    });
  });
});
