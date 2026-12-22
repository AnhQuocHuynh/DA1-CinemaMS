import apiClient from '../lib/apiClient';
import keycloak from '../lib/keycloak';
import { useAuthStore } from '../store/authStore';
import {
  BackendOrder,
  BackendVoucher,
  SeatMap,
  TicketDetails,
} from '../types/booking';
import { ShowtimeSeatResponse } from '../types/showtime';
import { parseVND } from '../utils/formatters';
import { groupSeatsByRow } from '../utils/seatGridUtils';

// ── Seat map ────────────────────────────────────────────────────────────────

/**
 * GET /showtimes/{showtimeId}/seats
 * Returns a flat array; we group by rowLabel to build the SeatMap grid.
 */
export const bookingService = {
  getSeatMap: async (showtimeId: string | number): Promise<SeatMap> => {
    const response = await apiClient.get<{ success: boolean; data: ShowtimeSeatResponse[] }>(
      `/showtimes/${showtimeId}/seats`
    );

    const apiSeats: ShowtimeSeatResponse[] = response.data?.data ?? [];
    const rows = groupSeatsByRow(apiSeats);

    return { rows };
  },

  // ── Seat hold ─────────────────────────────────────────────────────────────

  /**
   * POST /showtimes/{showtimeId}/hold
   * seatIds are the ShowtimeSeat PKs (numeric).
   */
  holdSeats: async (showtimeId: string | number, seatIds: number[]): Promise<void> => {
    await apiClient.post(`/showtimes/${showtimeId}/hold`, { seatIds });
  },

  /**
   * DELETE /showtimes/{showtimeId}/hold
   * Releases previously held seats so other users can select them.
   */
  releaseHeldSeats: async (showtimeId: string | number, seatIds: number[]): Promise<void> => {
    await apiClient.delete(`/showtimes/${showtimeId}/hold`, { data: { seatIds } });
  },

  /**
   * Best-effort DELETE /showtimes/{showtimeId}/hold using fetch keepalive
   * for pagehide/tab-close transitions where Axios requests would be aborted.
   */
  releaseHeldSeatsKeepalive: (showtimeId: string | number, seatIds: number[]): void => {
    if (!showtimeId || seatIds.length === 0) return;
    const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api';
    const token = keycloak.token || useAuthStore.getState().token;
    void fetch(`${apiBaseUrl}/showtimes/${showtimeId}/hold`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ seatIds }),
      keepalive: true,
    }).catch(() => {});
  },

  // ── Voucher ───────────────────────────────────────────────────────────────

  /** GET /vouchers/validate/{code} — raw Voucher (no ApiResponse wrapper) */
  validateVoucher: async (code: string): Promise<BackendVoucher> => {
    const response = await apiClient.get<BackendVoucher>(`/vouchers/validate/${code}`);
    return response.data;
  },

  // ── Order ─────────────────────────────────────────────────────────────────

  /**
   * POST /orders — raw Order response (no ApiResponse wrapper)
   */
  createOrder: async (payload: {
    userId: number;
    showtimeId: number;
    seatIds: number[];
    voucherCode?: string | null;
  }): Promise<BackendOrder> => {
    const response = await apiClient.post<BackendOrder>('/orders', {
      userId: payload.userId,
      showtimeId: payload.showtimeId,
      seatIds: payload.seatIds,
      voucherCode: payload.voucherCode || null,
    });
    return response.data;
  },

  /**
   * GET /orders/{orderId} — fetch order details
   */
  getOrderById: async (orderId: number): Promise<BackendOrder> => {
    const response = await apiClient.get<BackendOrder>(`/orders/${orderId}`);
    return response.data;
  },

  /**
   * GET /orders/users/{userId} — fetch all orders for a user
   */
  getUserOrders: async (userId: number): Promise<BackendOrder[]> => {
    const response = await apiClient.get<BackendOrder[]>(`/orders/users/${userId}`);
    return response.data ?? [];
  },


  // ── Tickets ───────────────────────────────────────────────────────────────

  /** GET /tickets/code/{ticketCode} — raw TicketResponse */
  getTicketByCode: async (ticketCode: string): Promise<TicketDetails> => {
    const response = await apiClient.get<{
      id: number;
      orderId: number;
      userId: number;
      showtimeSeatId: number;
      ticketCode: string;
      qrCodeData: string;
      price: string;
      status: string;
      checkedInAt: string | null;
      createdAt: string;
      movieName?: string;
      movieTitle?: string;
      eventTitle?: string;
      displayTitle?: string;
      startTime?: string;
      endTime?: string;
      cinemaName?: string;
      roomName?: string;
      seatLabel?: string;
      seatTypeName?: string;
    }>(`/tickets/code/${ticketCode}`);

    const raw = response.data;
    const dt = raw.startTime ? new Date(raw.startTime) : null;
    return {
      ticketCode: raw.ticketCode,
      orderId: raw.orderId,
      movieTitle: raw.displayTitle || raw.movieTitle || raw.movieName || raw.eventTitle || '',
      cinemaName: raw.cinemaName || '',
      hallName: raw.roomName || '',
      showtime: raw.startTime || '',
      date: dt ? dt.toLocaleDateString('vi-VN') : '',
      time: dt ? dt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '',
      seats: raw.seatLabel ? [raw.seatLabel] : [],
      seatLabel: raw.seatLabel,
      seatTypeName: raw.seatTypeName,
      qrCodeData: raw.qrCodeData,
      price: parseVND(raw.price),
      status: raw.status,
      posterUrl: '',
    };
  },

  /** GET /tickets/users/{userId} — array of raw TicketResponse */
  getUserTickets: async (userId: number) => {
    const response = await apiClient.get<
      Array<{
        id: number;
        orderId: number;
        ticketCode: string;
        price: string;
        status: string;
        createdAt: string;
        movieName?: string;
        movieTitle?: string;
        eventTitle?: string;
        displayTitle?: string;
        startTime?: string;
        endTime?: string;
        cinemaName?: string;
        roomName?: string;
      }>
    >(`/tickets/users/${userId}`);
    return response.data ?? [];
  },

  // ── Orders ────────────────────────────────────────────────────────────────

  /** GET /tickets/orders/{orderId} — all tickets for an order */
  getOrderTickets: async (orderId: number) => {
    const response = await apiClient.get<
      Array<{
        id: number;
        orderId: number;
        ticketCode: string;
        qrCodeData: string;
        price: string;
        status: string;
        createdAt: string;
        movieName?: string;
        eventTitle?: string;
        displayTitle?: string;
        startTime?: string;
        endTime?: string;
        cinemaName?: string;
        roomName?: string;
        seatLabel?: string;
        seatTypeName?: string;
      }>
    >(`/tickets/orders/${orderId}`);
    return response.data ?? [];
  },

  // ── Refund ────────────────────────────────────────────────────────────────

  refundOrder: async (orderId: number, reason: string): Promise<BackendOrder> => {
    const response = await apiClient.post<BackendOrder>(`/orders/${orderId}/refund`, { reason });
    return response.data;
  },

  // ── Check-in ──────────────────────────────────────────────────────────────

  checkInTicket: async (ticketCode: string) => {
    const response = await apiClient.post(`/tickets/check-in`, { ticketCode });
    return response.data;
  },
};
