import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../../contexts/ToastContext';
import { CinemaResponse } from '../../../services/cinemaService';

interface UserRoleModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: any) => Promise<void>;
  onAssignCinema?: (userId: string | number, cinemaId: number | null) => Promise<void>;
  cinemas?: CinemaResponse[];
  user: any;
}

export const UserRoleModal: React.FC<UserRoleModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  onAssignCinema,
  cinemas = [],
  user,
}) => {
  const { t } = useTranslation();
  const { addToast } = useToast();
  const [activeRole, setActiveRole] = useState<'customer' | 'staff' | 'admin'>('customer');
  const [selectedCinemaId, setSelectedCinemaId] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (user && user.roles) {
      if (user.roles.admin) setActiveRole('admin');
      else if (user.roles.staff) setActiveRole('staff');
      else setActiveRole('customer');

      setSelectedCinemaId(user.cinemaId ?? null);
    }
  }, [user, isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const rolesToSubmit = {
        customer: activeRole === 'customer',
        staff: activeRole === 'staff',
        admin: activeRole === 'admin',
      };
      await onSubmit({ roles: rolesToSubmit });

      // Update cinema assignment if user is staff and onAssignCinema is provided
      if (onAssignCinema) {
        const targetCinemaId = activeRole === 'staff' ? selectedCinemaId : null;
        if (targetCinemaId !== (user.cinemaId ?? null)) {
          await onAssignCinema(user.id, targetCinemaId);
        }
      }

      addToast(t('adminUserRoleModal.updateSuccess', { name: user.name, defaultValue: 'User settings updated for {{name}}' }), 'success');
      onClose();
    } catch (err: any) {
      addToast(err?.message || t('adminUserRoleModal.updateError', 'Failed to update roles'), 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen || !user) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in">
      <div className="bg-surface-container-lowest w-full max-w-sm rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        <div className="px-6 py-4 border-b border-surface-container flex items-center justify-between bg-surface-container-low/50">
          <h2 className="text-lg font-bold text-on-surface">{t('adminUserRoleModal.title', 'Edit Roles')}</h2>
          <button onClick={onClose} aria-label={t('common.close', 'Close')} className="text-on-surface-variant hover:text-error p-1 rounded-md">✕</button>
        </div>
        
        <div className="p-6 text-center">
          <div className="w-16 h-16 bg-primary-container text-primary font-bold flex items-center justify-center rounded-full text-xl mx-auto mb-4">
            {user.name.split(' ').map((p: string) => p[0]).join('')}
          </div>
          <h3 className="font-bold text-lg text-on-surface">{user.name}</h3>
          <p className="text-sm text-on-surface-variant mb-2">{user.email}</p>

          <div className="grid grid-cols-2 gap-2 text-left bg-surface-container-low rounded-lg p-3 mb-6 text-sm">
            <div className="text-on-surface-variant font-medium">{t('adminUserRoleModal.phone', 'Phone:')}</div>
            <div className="text-on-surface">{user.phone || t('adminUserRoleModal.na', 'N/A')}</div>
            
            <div className="text-on-surface-variant font-medium">{t('adminUserRoleModal.gender', 'Gender:')}</div>
            <div className="text-on-surface capitalize">{user.gender?.toLowerCase() || t('adminUserRoleModal.na', 'N/A')}</div>
            
            <div className="text-on-surface-variant font-medium">{t('adminUserRoleModal.dob', 'DOB:')}</div>
            <div className="text-on-surface">
              {user.dateOfBirth ? new Date(user.dateOfBirth).toLocaleDateString() : t('adminUserRoleModal.na', 'N/A')}
            </div>
          </div>

          <form id="role-form" onSubmit={handleSubmit} className="space-y-4 text-left">
            <div className="space-y-1">
              <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminUserRoleModal.accessLevel', 'Access Level')}</label>
              <select 
                value={activeRole} 
                onChange={(e) => setActiveRole(e.target.value as any)}
                className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface focus:ring-1 focus:ring-primary outline-none"
              >
                <option value="customer">{t('adminUserRoleModal.roleCustomer', 'Customer')}</option>
                <option value="staff">{t('adminUserRoleModal.roleStaff', 'Staff')}</option>
                <option value="admin">{t('adminUserRoleModal.roleAdmin', 'Admin')}</option>
              </select>
            </div>

            {activeRole === 'staff' && (
              <div className="space-y-1 pt-2 border-t border-outline-variant/40 animate-fade-in">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminUserRoleModal.assignedCinema', 'Assigned Cinema')}</label>
                  <span className="text-[10px] text-blue-700 dark:text-blue-300 font-semibold bg-blue-500/10 border border-blue-500/30 px-2 py-0.5 rounded">{t('adminUserRoleModal.scopeGuard', 'Scope Guard')}</span>
                </div>
                <select
                  value={selectedCinemaId === null ? '' : String(selectedCinemaId)}
                  onChange={(e) => setSelectedCinemaId(e.target.value ? Number(e.target.value) : null)}
                  className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface focus:ring-1 focus:ring-primary outline-none"
                >
                  <option value="">{t('adminUserRoleModal.unassignedOption', '-- Unassigned (No Cinema) --')}</option>
                  {cinemas.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.city ? `(${c.city})` : ''}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-on-surface-variant mt-1">
                  {t('adminUserRoleModal.scopeGuardHint', 'Staff can only scan tickets and approve rental requests for their assigned cinema.')}
                </p>
              </div>
            )}
          </form>
        </div>
        
        <div className="px-6 py-4 border-t border-surface-container bg-surface-container-lowest flex justify-end gap-3">
          <button type="button" onClick={onClose} disabled={isSubmitting} className="px-4 py-2 rounded-lg font-bold text-sm text-on-surface-variant hover:bg-surface-container">{t('common.cancel', 'Cancel')}</button>
          <button type="submit" form="role-form" disabled={isSubmitting} className="px-6 py-2 rounded-lg font-bold text-sm bg-primary text-on-primary hover:opacity-90">
            {isSubmitting ? t('adminUserRoleModal.saving', 'Saving...') : t('adminUserRoleModal.saveRoles', 'Save Roles')}
          </button>
        </div>
      </div>
    </div>
  );
};
