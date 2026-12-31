import apiClient from '../lib/apiClient';
import {
  StaffBookingListItem,
  StaffBookingValidation,
  StaffCounterBookingRequest,
  StaffCounterBookingResult,
  StaffDashboardSummary,
  StaffScanResult,
  StaffValidationStats,
} from '../types/staff';

export const staffService = {
  getStaffDashboard: async (): Promise<StaffDashboardSummary> => {
    const response = await apiClient.get<{ success: boolean; data: StaffDashboardSummary }>(
      '/staff/dashboard/summary'
    );
    return response.data.data;
  },

  getBookingsList: async (): Promise<StaffBookingListItem[]> => {
    const response = await apiClient.get<{ success: boolean; data: StaffBookingListItem[] }>(
      '/staff/dashboard/bookings/today?limit=10'
    );
    return response.data.data ?? [];
  },

  getValidationStats: async (): Promise<StaffValidationStats> => {
    const response = await apiClient.get<{ success: boolean; data: StaffValidationStats }>(
      '/staff/dashboard/validation/stats'
    );
    return response.data.data;
  },

  getValidationBookings: async (): Promise<StaffBookingValidation[]> => {
    const response = await apiClient.get<{ success: boolean; data: StaffBookingValidation[] }>(
      '/staff/dashboard/validation/bookings?limit=20'
    );
    return response.data.data ?? [];
  },

  createCounterBooking: async (
    payload: StaffCounterBookingRequest
  ): Promise<StaffCounterBookingResult> => {
    const response = await apiClient.post<{ success: boolean; data: StaffCounterBookingResult }>(
      '/staff/bookings',
      payload
    );
    return response.data.data;
  },

  lookupMemberByPhone: async (
    phone: string
  ): Promise<{ id: number; fullName: string; phone: string; tier?: string; loyaltyPoints?: number } | null> => {
    try {
      const response = await apiClient.get<{
        success: boolean;
        data: { id: number; fullName: string; phone: string; tier?: string; loyaltyPoints?: number };
      }>(`/users/lookup?phone=${encodeURIComponent(phone)}`);
      return response.data.data ?? null;
    } catch {
      return null;
    }
  },

  scanTicket: async (ticketCode: string): Promise<StaffScanResult> => {
    const response = await apiClient.post<{
      ticketCode: string;
      seatLabel?: string;
      seatTypeName?: string;
      status: string;
    }>('/tickets/check-in', { ticketCode });

    return {
      status: response.data.status === 'CHECKED_IN' ? 'valid' : 'invalid',
      seatLabel: response.data.seatLabel || response.data.ticketCode,
      ticketType: response.data.seatTypeName || 'Ticket',
    };
  },

  lookupTicket: async (query: string): Promise<StaffBookingValidation> => {
    const trimmed = query.trim();
    const response = await apiClient.get<{
      orderId: number;
      ticketCode: string;
      movieTitle?: string;
      eventTitle?: string;
      displayTitle?: string;
      seatLabel?: string;
      startTime?: string;
      status: string;
      userId?: number;
    }>(`/tickets/code/${encodeURIComponent(trimmed)}`);

    const showtime = response.data.startTime
      ? new Date(response.data.startTime).toLocaleString('vi-VN', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : 'N/A';

    const ticketCode = response.data.ticketCode || trimmed.toUpperCase();
    const bookingRef = response.data.orderId ? `#BK-${response.data.orderId}` : '';
    const customerName = response.data.userId
      ? `Customer #${response.data.userId}${bookingRef ? ` (${bookingRef})` : ''}`
      : bookingRef
        ? `Order ${bookingRef}`
        : 'Unknown customer';
    const baseTitle =
      response.data.displayTitle || response.data.movieTitle || response.data.eventTitle || 'Unknown showtime';
    const movieTitle = response.data.seatLabel ? `${baseTitle} • Seat ${response.data.seatLabel}` : baseTitle;
    const status: StaffBookingValidation['status'] =
      response.data.status === 'CHECKED_IN' || response.data.status === 'USED'
        ? 'validated'
        : response.data.status === 'EXPIRED'
          ? 'expired'
          : response.data.status === 'CANCELLED' || response.data.status === 'REFUNDED'
            ? 'cancelled'
            : 'pending';

    return {
      id: ticketCode,
      orderId: response.data.orderId,
      seatLabel: response.data.seatLabel,
      customerName,
      movieTitle,
      showtime,
      status,
    };
  },
};
