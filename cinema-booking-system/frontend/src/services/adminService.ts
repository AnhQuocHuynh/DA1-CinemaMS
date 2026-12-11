import apiClient from '../lib/apiClient';
import {
  AdminDashboardOverview,
  AdminLiveSale,
  AdminMovieListItem,
  AdminPopularMovie,
  AdminRevenuePoint,
  AdminSystemHealth,
  AdminTheater,
  AdminUserPermission,
  AdminVoucher,
  PagedResult,
  UserDto,
} from '../types/admin';
import { formatVND } from '../utils/formatters';

// Admin Service
export const adminService = {
  // Dashboard Stats
  getDashboardOverview: async (): Promise<AdminDashboardOverview> => {
    console.log('[ADMIN] Fetching dashboard overview...');
    const response = await apiClient.get<{ success: boolean; data: AdminDashboardOverview }>('/admin/dashboard/overview');
    const data = response.data.data;
    return {
      ...data,
      totalRevenue: Number(data.totalRevenue || 0),
      occupancyRate: Number(data.occupancyRate || 0),
      seatsSold: Number(data.seatsSold || 0),
      seatsAvailable: Number(data.seatsAvailable || 0),
      totalBookings: Number(data.totalBookings || 0),
      activeUsers: Number(data.activeUsers || 0),
      totalMovies: Number(data.totalMovies || 0),
    };
  },

  getRevenueSeries: async (): Promise<AdminRevenuePoint[]> => {
    console.log('[ADMIN] Fetching revenue series...');
    const response = await apiClient.get<{ success: boolean; data: AdminRevenuePoint[] }>('/admin/dashboard/revenue-series');
    return response.data.data.map((point) => ({
      ...point,
      revenue: Number(point.revenue || 0),
      orders: Number(point.orders || 0),
      tickets: Number(point.tickets || 0),
    }));
  },

  getLiveSales: async (limit: number = 5): Promise<AdminLiveSale[]> => {
    console.log('[ADMIN] Fetching live sales...');
    const response = await apiClient.get<{ success: boolean; data: AdminLiveSale[] }>(
      `/admin/dashboard/live-sales?limit=${limit}`
    );
    return response.data.data.map((sale) => ({
      ...sale,
      tickets: Number(sale.tickets || 0),
      amount: Number(sale.amount || 0),
    }));
  },

  getPopularMovies: async (): Promise<AdminPopularMovie[]> => {
    console.log('[ADMIN] Fetching popular movies...');
    const response = await apiClient.get<{ success: boolean; data: AdminPopularMovie[] }>('/admin/dashboard/popular-movies?limit=5');
    return response.data.data.map((movie) => ({
      ...movie,
      score: Number(movie.score || 0),
      ticketsSold: Number(movie.ticketsSold || 0),
      revenue: Number(movie.revenue || 0),
    }));
  },

  // ── Movies (CRUD) ──────────────────────────────────────────────────────────
  getMovieBookingCounts: async (): Promise<Record<string, number>> => {
    try {
      const response = await apiClient.get<{ success: boolean; data: Record<string, number | string> }>(
        '/admin/dashboard/movie-booking-counts'
      );
      const raw = response.data?.data ?? {};
      const normalized: Record<string, number> = {};
      for (const [movieId, count] of Object.entries(raw)) {
        normalized[movieId] = Number(count || 0);
      }
      return normalized;
    } catch (error) {
      console.warn('⚠️ [ADMIN] Failed to fetch movie booking counts, defaulting to 0:', error);
      return {};
    }
  },

  getMovieManagement: async (): Promise<AdminMovieListItem[]> => {
    console.log('🎬 [ADMIN] Fetching movies for management...');
    const [moviesResponse, bookingCounts] = await Promise.all([
      apiClient.get<{ success: boolean; data: any[] }>('/movies/all'),
      adminService.getMovieBookingCounts(),
    ]);
    return moviesResponse.data.data.map(m => ({
      id: m.id,
      title: m.title,
      status: m.active ? 'active' : 'inactive',
      bookings: bookingCounts[String(m.id)] ?? 0,
    }));
  },

  createMovie: async (movieData: any) => {
    console.log('🎬 [ADMIN] Creating movie:', movieData);
    const response = await apiClient.post<{ success: boolean; data: any }>('/movies', movieData);
    return response.data.data;
  },

  updateMovie: async (id: number | string, movieData: any) => {
    console.log(`🎬 [ADMIN] Updating movie ${id}:`, movieData);
    const response = await apiClient.put<{ success: boolean; data: any }>(`/movies/${id}`, movieData);
    return response.data.data;
  },

  deleteMovie: async (id: number | string) => {
    console.log(`🎬 [ADMIN] Deleting movie ${id}...`);
    const response = await apiClient.delete<{ success: boolean; data: any }>(`/movies/${id}`);
    return response.data.data;
  },

  // ── Theaters (CRUD) ────────────────────────────────────────────────────────
  getTheaters: async (): Promise<AdminTheater[]> => {
    console.log('🏛️ [ADMIN] Fetching theaters....');
    const response = await apiClient.get<{ success: boolean; data: any[] }>('/cinemas/with-rooms');
    return response.data.data.map((c) => ({
      id: String(c.id),
      name: c.name,
      region: c.city || 'Unknown',
      address: c.address,
      phone: c.phone,
      isExpanded: false,
      rooms: (c.rooms ?? []).map((r: any) => ({
        id: String(r.id),
        name: r.name,
        level: r.type || 'Standard',
        capacity: r.totalSeats || (r.rows * r.columns),
        technologies: [r.type].filter(Boolean),
        status: (r.underMaintenance ? 'maintenance' : 'operational') as 'maintenance' | 'operational',
        rows: r.rows || 10,
        columns: r.columns || 14,
      })),
    }));
  },

  createTheater: async (theaterData: any) => {
    console.log('🏛️ [ADMIN] Creating theater:', theaterData);
    const response = await apiClient.post<{ success: boolean; data: any }>('/cinemas', theaterData);
    return response.data.data;
  },

  updateTheater: async (id: number | string, theaterData: any) => {
    console.log(`🏛️ [ADMIN] Updating theater ${id}:`, theaterData);
    const response = await apiClient.put<{ success: boolean; data: any }>(`/cinemas/${id}`, theaterData);
    return response.data.data;
  },

  deleteTheater: async (id: number | string) => {
    console.log(`🏛️ [ADMIN] Deleting theater ${id}...`);
    const response = await apiClient.delete<{ success: boolean; data: any }>(`/cinemas/${id}`);
    return response.data.data;
  },

  createRoom: async (cinemaId: number | string, roomData: any) => {
    console.log(`🏛️ [ADMIN] Creating room for cinema ${cinemaId}:`, roomData);
    const response = await apiClient.post<{ success: boolean; data: any }>(`/cinemas/${cinemaId}/rooms`, roomData);
    return response.data.data;
  },

  updateRoom: async (cinemaId: number | string, roomId: number | string, roomData: any) => {
    console.log(`🏛️ [ADMIN] Updating room ${roomId} for cinema ${cinemaId}:`, roomData);
    const response = await apiClient.put<{ success: boolean; data: any }>(`/cinemas/${cinemaId}/rooms/${roomId}`, roomData);
    return response.data.data;
  },

  deleteRoom: async (cinemaId: number | string, roomId: number | string) => {
    console.log(`🏛️ [ADMIN] Deleting room ${roomId} in cinema ${cinemaId}...`);
    const response = await apiClient.delete<{ success: boolean; data: any }>(`/cinemas/${cinemaId}/rooms/${roomId}`);
    return response.data.data;
  },

  getRoomSeatMap: async (cinemaId: number | string, roomId: number | string) => {
    console.log(`💺 [ADMIN] Fetching seat map for room ${roomId}...`);
    const response = await apiClient.get<{ success: boolean; data: any[] }>(`/cinemas/${cinemaId}/rooms/${roomId}/seats`);
    return response.data.data;
  },

  updateRoomSeatMap: async (cinemaId: number | string, roomId: number | string, data: any) => {
    console.log(`💺 [ADMIN] Updating seat map for room ${roomId}...`, data);
    const response = await apiClient.put<{ success: boolean; data: any }>(`/cinemas/${cinemaId}/rooms/${roomId}/seats`, data);
    return response.data.data;
  },

  // ── Vouchers ───────────────────────────────────────────────────────────────
  getVouchers: async (): Promise<AdminVoucher[]> => {
    console.log('🎟️ [ADMIN] Fetching vouchers...');
    // Backend returns raw list (no ApiResponse wrapper)
    const response = await apiClient.get<any[]>('/vouchers');
    return response.data.map(v => ({
      id: String(v.id),
      code: v.code,
      discount:
        v.discountType === 'PERCENTAGE'
          ? `${v.discountValue}% OFF`
          : `${formatVND(Number(v.discountValue || 0))} OFF`,
      discountType: v.discountType,
      discountValue: v.discountValue !== undefined && v.discountValue !== null ? Number(v.discountValue) : undefined,
      maxDiscountAmount: v.maxDiscountAmount !== undefined && v.maxDiscountAmount !== null ? Number(v.maxDiscountAmount) : null,
      validFrom: v.validFrom ?? null,
      validUntil: v.validUntil ?? null,
      expiry: v.validUntil ? new Date(v.validUntil).toLocaleDateString() : 'No Expiry',
      usageUsed: v.usedCount || 0,
      usageLimit: v.usageLimit || null,
      status: v.active ? 'active' : 'inactive',
    }));
  },

  createVoucher: async (voucherData: any) => {
    console.log('🎟️ [ADMIN] Creating voucher:', voucherData);
    const response = await apiClient.post<any>('/vouchers', voucherData);
    return response.data;
  },

  updateVoucher: async (id: string | number, voucherData: any) => {
    console.log(`🎟️ [ADMIN] Updating voucher ${id}:`, voucherData);
    const response = await apiClient.put<any>(`/vouchers/${id}`, voucherData);
    return response.data;
  },

  deleteVoucher: async (id: string | number) => {
    console.log(`🎟️ [ADMIN] Deleting voucher ${id}...`);
    const response = await apiClient.delete<any>(`/vouchers/${id}`);
    return response.data;
  },

  // ── User Management ────────────────────────────────────────────────────────
  getUserPermissions: async (
    page: number = 1,
    pageSize: number = 20
  ): Promise<PagedResult<AdminUserPermission>> => {
    console.log('🧑‍💼 [ADMIN] Fetching user permissions...');
    const response = await apiClient.get<{ success: boolean; data: PagedResult<UserDto> }>('/users', {
      params: { page, pageSize },
    });
    const paged = response.data.data;
    const items: AdminUserPermission[] = (paged?.items ?? []).map((u: UserDto) => ({
      id: String(u.id),
      name: u.fullName || u.email.split('@')[0],
      email: u.email,
      phone: u.phone,
      gender: u.gender,
      dateOfBirth: u.dateOfBirth,
      status: u.active ? 'active' : 'deactivated',
      roles: {
        customer: u.roles?.includes('CUSTOMER') ?? false,
        staff: u.roles?.includes('STAFF') ?? false,
        admin: u.roles?.includes('ADMIN') ?? false,
      },
      cinemaId: u.cinemaId ?? null,
    }));

    return {
      items,
      totalCount: paged?.totalCount ?? items.length,
      page: paged?.page ?? page,
      pageSize: paged?.pageSize ?? pageSize,
    };
  },

  /**
   * Changes the Keycloak realm role of a user.
   * Calls PUT /api/users/{id}/role on the Identity Service.
   * @param id      Internal user ID (Long)
   * @param newRole One of: 'CUSTOMER' | 'ADMIN' | 'STAFF'
   */
  updateUserRole: async (id: string | number, newRole: string): Promise<void> => {
    console.log(`🧑‍💼 [ADMIN] Changing role of user ${id} to ${newRole}...`);
    await apiClient.put(`/users/${id}/role`, { newRole: newRole.toUpperCase() });
  },

  /**
   * Assigns a staff member to a cinema branch.
   * Calls PUT /api/users/{id}/cinema on the Identity Service.
   * @param id       Internal user ID (Long)
   * @param cinemaId Target CinemaId (Long or null to unassign)
   */
  assignStaffCinema: async (id: string | number, cinemaId: number | null): Promise<void> => {
    console.log(`🎬 [ADMIN] Assigning cinema ${cinemaId} to user ${id}...`);
    await apiClient.put(`/users/${id}/cinema`, { cinemaId });
  },

  getSystemHealth: async (): Promise<AdminSystemHealth | null> => {
    try {
      const response = await apiClient.get<{ status?: string; services?: Record<string, string> }>('/health');
      const rawServices = response.data?.services ?? {};
      const services: Record<string, string> = {};
      for (const [key, val] of Object.entries(rawServices)) {
        services[key] = String(val ?? 'Unknown');
      }
      return {
        status: String(response.data?.status ?? 'Unknown'),
        services,
      };
    } catch {
      return null;
    }
  },

  deleteUser: async (id: string | number): Promise<void> => {
    console.log(`🧑‍💼 [ADMIN] Deleting user ${id}...`);
    await apiClient.delete(`/users/${id}`);
  },
};
