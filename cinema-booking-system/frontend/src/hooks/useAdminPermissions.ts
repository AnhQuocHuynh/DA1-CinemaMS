import { useCallback, useEffect, useState } from 'react';
import { adminService } from '../services/adminService';
import { cinemaService, CinemaResponse } from '../services/cinemaService';
import { AdminUserPermission } from '../types/admin';

export const useAdminPermissions = () => {
  const [users, setUsers] = useState<AdminUserPermission[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [cinemas, setCinemas] = useState<CinemaResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const loadPermissions = useCallback(
    async (targetPage: number = page, targetPageSize: number = pageSize) => {
      setIsLoading(true);
      try {
        const [pagedUsers, cinemaData] = await Promise.all([
          adminService.getUserPermissions(targetPage, targetPageSize),
          cinemaService.getCinemas().catch((err) => {
            console.warn('Failed to load cinemas:', err);
            return [];
          }),
        ]);
        setUsers(pagedUsers.items);
        setTotalCount(pagedUsers.totalCount);
        setCinemas(cinemaData);
      } catch (error) {
        console.error('Failed to load permission data:', error);
      } finally {
        setIsLoading(false);
      }
    },
    [page, pageSize]
  );

  useEffect(() => {
    loadPermissions(page, pageSize);
  }, [loadPermissions, page, pageSize]);

  /**
   * Derives the single role name from the boolean roles map and calls the
   * real backend endpoint PUT /api/users/{id}/role.
   */
  const updateUserRole = async (id: string | number, data: { roles: Record<string, boolean> }) => {
    const newRole =
      Object.entries(data.roles).find(([, v]) => v)?.[0]?.toUpperCase() ?? 'CUSTOMER';
    await adminService.updateUserRole(id, newRole);
    await loadPermissions(page, pageSize);
  };

  /**
   * Assigns a staff member to a cinema branch.
   */
  const assignStaffCinema = async (id: string | number, cinemaId: number | null) => {
    await adminService.assignStaffCinema(id, cinemaId);
    await loadPermissions(page, pageSize);
  };

  /**
   * @todo NOT IMPLEMENTED — see adminService.deleteUser for details.
   */
  const deleteUser = async (id: string | number) => {
    await adminService.deleteUser(id);
    await loadPermissions(page, pageSize);
  };

  return {
    users,
    totalCount,
    page,
    pageSize,
    setPage,
    setPageSize,
    cinemas,
    isLoading,
    refetchUsers: () => loadPermissions(page, pageSize),
    updateUserRole,
    assignStaffCinema,
    deleteUser,
  };
};
