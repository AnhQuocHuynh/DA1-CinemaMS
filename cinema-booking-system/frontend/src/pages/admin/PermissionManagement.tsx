import React, { useState, useMemo } from 'react';
import { Building2, Search, AlertCircle, CheckCircle2 } from 'lucide-react';
import { AdminLayout } from '../../components/admin/AdminLayout';
import { AdminPageHeader } from '../../components/admin/AdminPageHeader';
import { AdminTopBar } from '../../components/admin/AdminTopBar';
import { useAdminPermissions } from '../../hooks/useAdminPermissions';
import { UserRoleModal } from '../../components/admin/modals/UserRoleModal';
import { useTranslation, Trans } from 'react-i18next';
import { useToast } from '../../contexts/ToastContext';

export const PermissionManagement: React.FC = () => {
  const { t } = useTranslation();
  const {
    users,
    totalCount,
    page,
    pageSize,
    setPage,
    setPageSize,
    cinemas,
    isLoading,
    updateUserRole,
    assignStaffCinema,
    deleteUser,
  } = useAdminPermissions();
  const { addToast } = useToast();

  const [activeTab, setActiveTab] = useState<'users' | 'cinema-assignment'>('users');
  const [isRoleModalOpen, setIsRoleModalOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<any>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [cinemaFilter, setCinemaFilter] = useState<string>('all');

  const cinemaMap = useMemo(() => new Map(cinemas.map((c) => [c.id, c])), [cinemas]);

  const handleEditClick = (user: any) => {
    setSelectedUser(user);
    setIsRoleModalOpen(true);
  };

  const handleDeleteClick = async (id: string | number) => {
    if (!window.confirm(t('adminPermissions.deleteConfirm', 'Are you sure you want to delete this user? This action cannot be undone.'))) {
      return;
    }
    try {
      await deleteUser(id);
      addToast(t('adminPermissions.deleteSuccess', 'User deleted successfully.'), 'success');
    } catch (err: any) {
      addToast(
        err?.response?.data?.message || err?.message || t('adminPermissions.deleteError', 'Failed to delete user.'),
        'error'
      );
    }
  };

  const handleRoleSubmit = async (data: any) => {
    if (selectedUser) {
      await updateUserRole(selectedUser.id, data);
    }
  };

  const handleInlineCinemaChange = async (userId: string | number, userName: string, rawCinemaId: string) => {
    const targetCinemaId = rawCinemaId ? Number(rawCinemaId) : null;
    try {
      await assignStaffCinema(userId, targetCinemaId);
      addToast(
        targetCinemaId
          ? t('adminPermissions.assignCinemaSuccess', {
              name: userName,
              cinema: cinemaMap.get(targetCinemaId)?.name || t('adminPermissions.cinemaFallback', 'cinema'),
              defaultValue: 'Assigned {{name}} to {{cinema}}',
            })
          : t('adminPermissions.unassignCinemaSuccess', {
              name: userName,
              defaultValue: 'Unassigned cinema from {{name}}',
            }),
        'success'
      );
    } catch (err: any) {
      addToast(err?.message || t('adminPermissions.assignCinemaError', 'Failed to update cinema assignment'), 'error');
    }
  };

  const totalUsers = totalCount || users.length;
  const totalPages = Math.max(1, Math.ceil(totalUsers / pageSize));
  const startItem = totalUsers === 0 ? 0 : (page - 1) * pageSize + 1;
  const endItem = Math.min(totalUsers, page * pageSize);
  const staffUsers = useMemo(() => users.filter((user) => user.roles.staff), [users]);
  const activeStaff = staffUsers.length;
  const assignedStaffCount = useMemo(() => staffUsers.filter((u) => u.cinemaId).length, [staffUsers]);
  const unassignedStaffCount = activeStaff - assignedStaffCount;

  // Filtered lists
  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      const q = searchQuery.toLowerCase();
      return u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
    });
  }, [users, searchQuery]);

  const filteredStaff = useMemo(() => {
    return staffUsers.filter((u) => {
      const q = searchQuery.toLowerCase();
      const matchesSearch = u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
      if (!matchesSearch) return false;
      if (cinemaFilter === 'all') return true;
      if (cinemaFilter === 'unassigned') return !u.cinemaId;
      return String(u.cinemaId) === cinemaFilter;
    });
  }, [staffUsers, searchQuery, cinemaFilter]);

  return (
    <AdminLayout activeItemId="permissions">
      <AdminTopBar title={t('adminPermissions.console', 'Admin Console')} searchPlaceholder={t('adminPermissions.search', 'Search users, roles, or staff...')} />
      <main className="p-6 md:p-8 space-y-8">
        <AdminPageHeader
          title={t('adminPermissions.title', 'User & Access Management')}
          subtitle={t('adminPermissions.subtitle', 'Configure user roles, Keycloak permissions, and staff cinema assignments across branches.')}
        />

        {/* Tab Navigation */}
        <div className="flex border-b border-outline-variant/40 gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('users')}
            className={`pb-3 text-sm font-bold uppercase tracking-wider transition-all relative ${
              activeTab === 'users'
                ? 'text-primary border-b-2 border-primary'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            {t('adminPermissions.tabAllUsers', { count: totalUsers, defaultValue: 'All Users ({{count}})' })}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('cinema-assignment')}
            className={`pb-3 text-sm font-bold uppercase tracking-wider transition-all relative flex items-center gap-2 ${
              activeTab === 'cinema-assignment'
                ? 'text-primary border-b-2 border-primary'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            <Building2 className="w-4 h-4" />
            <span>{t('adminPermissions.tabCinemaAssignment', { count: activeStaff, defaultValue: 'Cinema Assignment ({{count}} Staff)' })}</span>
            {unassignedStaffCount > 0 && (
              <span className="px-2 py-0.5 text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 rounded-full animate-pulse">
                {t('adminPermissions.unassignedBadgeCount', { count: unassignedStaffCount, defaultValue: '{{count}} unassigned' })}
              </span>
            )}
          </button>
        </div>

        {isLoading ? (
          <div className="text-center py-10 text-on-surface-variant">{t('adminPermissions.loading', 'Loading user permissions...')}</div>
        ) : (
          <>
                {/* Stat Cards */}
                {activeTab === 'users' ? (
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
                    <div className="bg-surface-container-lowest p-6 flex flex-col justify-between h-32 rounded-lg shadow-sm border border-outline-variant/40">
                      <span className="text-[0.7rem] uppercase tracking-widest font-semibold text-on-surface-variant">{t('adminPermissions.totalUsers', 'Total Users')}</span>
                      <span className="text-4xl font-bold tracking-tight text-on-surface">{totalUsers}</span>
                    </div>
                    <div className="bg-surface-container-low p-6 flex flex-col justify-between h-32 border-l-4 border-primary rounded-lg shadow-sm">
                      <span className="text-[0.7rem] uppercase tracking-widest font-semibold text-primary">{t('adminPermissions.activeStaff', 'Active Staff')}</span>
                      <span className="text-4xl font-bold tracking-tight text-on-surface">{activeStaff}</span>
                    </div>
                    <div className="bg-surface-container-lowest p-6 flex flex-col justify-between h-32 rounded-lg shadow-sm border border-outline-variant/40">
                      <span className="text-[0.7rem] uppercase tracking-widest font-semibold text-on-surface-variant">{t('adminPermissions.staffAssigned', 'Staff Assigned')}</span>
                      <span className="text-4xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400">{assignedStaffCount}</span>
                    </div>
                    <div className="bg-surface-container-lowest p-6 flex flex-col justify-between h-32 rounded-lg shadow-sm border border-outline-variant/40">
                      <span className="text-[0.7rem] uppercase tracking-widest font-semibold text-on-surface-variant">{t('adminPermissions.totalCinemas', 'Total Cinemas')}</span>
                      <span className="text-4xl font-bold tracking-tight text-on-surface">{cinemas.length}</span>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
                    <div className="bg-surface-container-lowest p-6 flex flex-col justify-between h-32 rounded-lg shadow-sm border border-outline-variant/40">
                      <span className="text-[0.7rem] uppercase tracking-widest font-semibold text-on-surface-variant">{t('adminPermissions.totalStaff', 'Total Staff')}</span>
                      <span className="text-4xl font-bold tracking-tight text-on-surface">{activeStaff}</span>
                    </div>
                    <div className="bg-surface-container-low p-6 flex flex-col justify-between h-32 border-l-4 border-emerald-600 rounded-lg shadow-sm">
                      <span className="text-[0.7rem] uppercase tracking-widest font-semibold text-emerald-700 dark:text-emerald-400">{t('adminPermissions.assignedToCinema', 'Assigned to Cinema')}</span>
                      <span className="text-4xl font-bold tracking-tight text-emerald-700 dark:text-emerald-400">{assignedStaffCount}</span>
                    </div>
                    <div className={`p-6 flex flex-col justify-between h-32 rounded-lg shadow-sm border ${unassignedStaffCount > 0 ? 'bg-amber-500/10 border-amber-500/30 border-l-4 border-l-amber-500' : 'bg-surface-container-lowest border-outline-variant/40'}`}>
                      <span className={`text-[0.7rem] uppercase tracking-widest font-semibold ${unassignedStaffCount > 0 ? 'text-amber-800 dark:text-amber-300' : 'text-on-surface-variant'}`}>
                        {t('adminPermissions.unassignedStaff', 'Unassigned Staff')}
                      </span>
                      <span className={`text-4xl font-bold tracking-tight ${unassignedStaffCount > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-on-surface'}`}>
                        {unassignedStaffCount}
                      </span>
                    </div>
                    <div className="bg-surface-container-lowest p-6 flex flex-col justify-between h-32 rounded-lg shadow-sm border border-outline-variant/40">
                      <span className="text-[0.7rem] uppercase tracking-widest font-semibold text-on-surface-variant">{t('adminPermissions.cinemaBranches', 'Cinema Branches')}</span>
                      <span className="text-4xl font-bold tracking-tight text-on-surface">{cinemas.length}</span>
                    </div>
                  </div>
                )}

                {/* Filter / Search Bar */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 bg-surface-container-lowest p-4 rounded-lg shadow-sm border border-outline-variant/40">
                  <div className="relative flex-1 max-w-md">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
                    <input
                      type="text"
                      placeholder={
                        activeTab === 'users'
                          ? t('adminPermissions.searchUsersPlaceholder', 'Search by name or email...')
                          : t('adminPermissions.searchStaffPlaceholder', 'Search staff member...')
                      }
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full pl-9 pr-4 py-2 text-sm bg-surface-container-low border border-outline-variant/40 text-on-surface placeholder:text-on-surface-variant/70 rounded-md focus:outline-none focus:ring-1 focus:ring-primary focus:bg-surface-container-lowest transition-all"
                    />
                  </div>

                  {activeTab === 'cinema-assignment' && (
                    <div className="flex items-center gap-3">
                      <label htmlFor="cinema-filter-select" className="text-xs font-semibold text-on-surface-variant whitespace-nowrap">{t('adminPermissions.filterBranch', 'Filter Branch:')}</label>
                      <select
                        id="cinema-filter-select"
                        value={cinemaFilter}
                        onChange={(e) => setCinemaFilter(e.target.value)}
                        className="text-sm bg-surface-container-low border border-outline-variant/40 text-on-surface rounded-md px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary"
                      >
                        <option value="all">{t('adminPermissions.allBranchesOption', { count: staffUsers.length, defaultValue: 'All Branches ({{count}})' })}</option>
                        <option value="unassigned">{t('adminPermissions.unassignedOnlyOption', { count: unassignedStaffCount, defaultValue: '⚠️ Unassigned Only ({{count}})' })}</option>
                        {cinemas.map((c) => (
                          <option key={c.id} value={String(c.id)}>
                            📍 {c.name} ({c.city})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

            {/* Table Area */}
              {activeTab === 'users' ? (
                <section className="bg-surface-container-low p-1 rounded-lg">
                  <div className="bg-surface-container-lowest overflow-hidden shadow-sm rounded-lg">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-surface-container-low border-b border-outline-variant/40">
                          <th className="px-6 py-4 text-[0.7rem] uppercase tracking-wider font-bold text-on-surface-variant">{t('adminPermissions.userDetails', 'User Details')}</th>
                          <th className="px-6 py-4 text-[0.7rem] uppercase tracking-wider font-bold text-on-surface-variant">{t('adminPermissions.accessLevel', 'Access Level')}</th>
                          <th className="px-6 py-4 text-[0.7rem] uppercase tracking-wider font-bold text-on-surface-variant">{t('adminPermissions.assignedCinema', 'Assigned Cinema')}</th>
                          <th className="px-6 py-4 text-[0.7rem] uppercase tracking-wider font-bold text-on-surface-variant">{t('adminPermissions.status', 'Status')}</th>
                          <th className="px-6 py-4 text-right"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-outline-variant/30">
                        {filteredUsers.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-6 py-10 text-center text-on-surface-variant text-sm">
                              {t('adminPermissions.noUsersFound', 'No users found matching your search.')}
                            </td>
                          </tr>
                        ) : (
                          filteredUsers.map((user) => {
                            const assignedCinema = user.cinemaId ? cinemaMap.get(user.cinemaId) : null;
                            const statusLabel = user.status === 'active'
                              ? t('adminPermissions.statusActive', 'Active')
                              : user.status === 'deactivated'
                                ? t('adminPermissions.statusDeactivated', 'Deactivated')
                                : user.status;
                            return (
                              <tr key={user.id} className="hover:bg-surface-container-low/70 transition-colors group">
                                <td className="px-6 py-4">
                                  <div className="flex items-center gap-4">
                                    <div className="w-10 h-10 bg-primary/10 text-primary font-bold flex items-center justify-center rounded text-sm">
                                      {user.name.split(' ').map((part: string) => part[0]).join('')}
                                    </div>
                                    <div>
                                      <p className="text-sm font-semibold text-on-surface">{user.name}</p>
                                      <p className="text-xs text-on-surface-variant">{user.email}</p>
                                    </div>
                                  </div>
                                </td>
                                <td className="px-6 py-4">
                                  <span className={`px-3 py-1 font-bold text-xs rounded-full uppercase tracking-wider border ${user.roles.admin
                                      ? 'bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-500/30'
                                      : user.roles.staff
                                        ? 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30'
                                        : 'bg-surface-container text-on-surface-variant border-outline-variant/30'
                                    }`}>
                                    {user.roles.admin
                                      ? t('adminPermissions.roleAdmin', 'Admin')
                                      : user.roles.staff
                                        ? t('adminPermissions.roleStaff', 'Staff')
                                        : t('adminPermissions.roleCustomer', 'Customer')}
                                  </span>
                                </td>
                                <td className="px-6 py-4">
                                  {user.roles.admin ? (
                                    <span className="text-xs font-semibold text-on-surface-variant">{t('adminPermissions.allCinemasGlobal', 'All Cinemas (Global)')}</span>
                                  ) : user.roles.staff ? (
                                    assignedCinema ? (
                                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/30 rounded-md text-xs font-semibold">
                                        <Building2 className="w-3.5 h-3.5" />
                                        {assignedCinema.name}
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30 rounded-md text-xs font-semibold">
                                        <AlertCircle className="w-3.5 h-3.5" />
                                        {t('adminPermissions.unassigned', 'Unassigned')}
                                      </span>
                                    )
                                  ) : (
                                    <span className="text-xs text-on-surface-variant/70">—</span>
                                  )}
                                </td>
                                <td className="px-6 py-4">
                                  <span
                                    className={`px-2 py-1 rounded text-[10px] font-bold uppercase tracking-tight ${user.status === 'active'
                                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                                        : 'bg-surface-container text-on-surface-variant'
                                      }`}
                                  >
                                    {statusLabel}
                                  </span>
                                </td>
                                <td className="px-6 py-4 text-right">
                                  <div className="flex items-center gap-2 justify-end">
                                    <button
                                      onClick={() => handleEditClick(user)}
                                      className="px-3 py-1 bg-surface-container-low text-primary text-[10px] uppercase font-bold tracking-widest rounded hover:bg-primary/10 transition-colors"
                                    >
                                      {t('adminPermissions.edit', 'Edit')}
                                    </button>
                                    <button
                                      onClick={() => handleDeleteClick(user.id)}
                                      disabled={user.status === 'deactivated'}
                                      className="px-3 py-1 text-on-surface-variant hover:text-error text-[10px] uppercase font-bold tracking-widest rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                      {t('adminPermissions.delete', 'Delete')}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 bg-surface-container-lowest border-t border-outline-variant/40 rounded-b-lg text-xs text-on-surface-variant">
                    <span>
                      <Trans
                        i18nKey="adminPermissions.showingUsers"
                        values={{ start: startItem, end: endItem, total: totalUsers }}
                        defaults="Showing <strong>{{start}}–{{end}}</strong> of <strong>{{total}}</strong> users"
                        components={{ strong: <strong className="text-on-surface" /> }}
                      />
                    </span>
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1.5">
                        <span>{t('adminPermissions.rowsLabel', 'Rows:')}</span>
                        <select
                          aria-label={t('adminPermissions.usersPerPageAria', 'Users per page')}
                          value={pageSize}
                          onChange={(e) => {
                            setPageSize(Number(e.target.value));
                            setPage(1);
                          }}
                          className="bg-surface-container-low border border-outline-variant/40 rounded px-2 py-1 text-xs font-semibold text-on-surface"
                        >
                          <option value={10}>10</option>
                          <option value={20}>20</option>
                          <option value={50}>50</option>
                        </select>
                      </label>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                          disabled={page <= 1}
                          className="px-3 py-1 rounded border border-outline-variant/40 font-semibold text-on-surface hover:bg-surface-container-low disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          {t('adminPermissions.previous', 'Previous')}
                        </button>
                        <span className="px-2 font-semibold text-on-surface">
                          {page} / {totalPages}
                        </span>
                        <button
                          type="button"
                          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                          disabled={page >= totalPages}
                          className="px-3 py-1 rounded border border-outline-variant/40 font-semibold text-on-surface hover:bg-surface-container-low disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          {t('adminPermissions.next', 'Next')}
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              ) : (
                /* Cinema Assignment (Staff) Tab */
                <section className="bg-surface-container-low p-1 rounded-lg">
                  <div className="bg-surface-container-lowest overflow-hidden shadow-sm rounded-lg">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-surface-container-low border-b border-outline-variant/40">
                          <th className="px-6 py-4 text-[0.7rem] uppercase tracking-wider font-bold text-on-surface-variant">{t('adminPermissions.colStaffMember', 'Staff Member')}</th>
                          <th className="px-6 py-4 text-[0.7rem] uppercase tracking-wider font-bold text-on-surface-variant">{t('adminPermissions.colCurrentScope', 'Current Scope')}</th>
                          <th className="px-6 py-4 text-[0.7rem] uppercase tracking-wider font-bold text-on-surface-variant">{t('adminPermissions.colAssignedBranch', 'Assigned Cinema Branch')}</th>
                          <th className="px-6 py-4 text-[0.7rem] uppercase tracking-wider font-bold text-on-surface-variant">{t('adminPermissions.colQuickReassign', 'Quick Reassign')}</th>
                          <th className="px-6 py-4 text-right"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-outline-variant/30">
                        {filteredStaff.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-6 py-12 text-center text-on-surface-variant text-sm">
                              {t('adminPermissions.noStaffMatch', 'No staff members match the selected filter.')}
                            </td>
                          </tr>
                        ) : (
                          filteredStaff.map((staff) => {
                            const currentCinema = staff.cinemaId ? cinemaMap.get(staff.cinemaId) : null;
                            return (
                              <tr key={staff.id} className="hover:bg-surface-container-low/70 transition-colors group">
                                <td className="px-6 py-4">
                                  <div className="flex items-center gap-4">
                                    <div className="w-10 h-10 bg-primary/10 text-primary font-bold flex items-center justify-center rounded text-sm">
                                      {staff.name.split(' ').map((p: string) => p[0]).join('')}
                                    </div>
                                    <div>
                                      <p className="text-sm font-semibold text-on-surface">{staff.name}</p>
                                      <p className="text-xs text-on-surface-variant">{staff.email}</p>
                                    </div>
                                  </div>
                                </td>
                                <td className="px-6 py-4">
                                  {currentCinema ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 rounded-md text-xs font-semibold">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      {t('adminPermissions.activeAtBranch', 'Active at Branch')}
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30 rounded-md text-xs font-semibold">
                                      <AlertCircle className="w-3.5 h-3.5" />
                                      {t('adminPermissions.needsAssignment', 'Needs Assignment')}
                                    </span>
                                  )}
                                </td>
                                <td className="px-6 py-4">
                                  {currentCinema ? (
                                    <div>
                                      <p className="text-sm font-semibold text-on-surface">{currentCinema.name}</p>
                                      <p className="text-xs text-on-surface-variant">{currentCinema.city} • {currentCinema.address}</p>
                                    </div>
                                  ) : (
                                    <span className="text-xs text-amber-700 dark:text-amber-300 font-medium">
                                      {t('adminPermissions.notAssignedHint', 'Not assigned (cannot verify tickets or rentals)')}
                                    </span>
                                  )}
                                </td>
                                <td className="px-6 py-4">
                                  <select
                                    aria-label={t('adminPermissions.assignCinemaAria', { name: staff.name, defaultValue: 'Assign cinema branch for {{name}}' })}
                                    value={staff.cinemaId === null ? '' : String(staff.cinemaId)}
                                    onChange={(e) => handleInlineCinemaChange(staff.id, staff.name, e.target.value)}
                                    className="text-xs bg-surface-container-low border border-outline-variant/40 rounded-lg px-3 py-1.5 focus:ring-1 focus:ring-primary focus:bg-surface-container-lowest transition-all font-medium text-on-surface"
                                  >
                                    <option value="">{t('adminPermissions.unassignedNoneOption', '-- Unassigned (None) --')}</option>
                                    {cinemas.map((c) => (
                                      <option key={c.id} value={String(c.id)}>
                                        📍 {c.name} ({c.city})
                                      </option>
                                    ))}
                                  </select>
                                </td>
                                <td className="px-6 py-4 text-right">
                                  <button
                                    type="button"
                                    onClick={() => handleEditClick(staff)}
                                    className="px-3 py-1 bg-surface-container-low text-primary text-[10px] uppercase font-bold tracking-widest rounded hover:bg-primary/10 transition-colors"
                                  >
                                    {t('adminPermissions.fullEdit', 'Full Edit')}
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </>
          )}
        </main>

        <UserRoleModal
          isOpen={isRoleModalOpen}
          onClose={() => setIsRoleModalOpen(false)}
          onSubmit={handleRoleSubmit}
          onAssignCinema={assignStaffCinema}
          cinemas={cinemas}
          user={selectedUser}
        />
      </AdminLayout>
      );
};
