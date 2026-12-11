import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../../contexts/ToastContext';

interface RoomModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: any) => Promise<void>;
  cinemaName: string;
  initialData?: any;
}

export const RoomModal: React.FC<RoomModalProps> = ({ isOpen, onClose, onSubmit, cinemaName, initialData }) => {
  const { t } = useTranslation();
  const { addToast } = useToast();
  const [formData, setFormData] = useState({
    name: '',
    type: 'Standard',
    totalSeats: 100,
    rows: 10,
    columns: 10,
    active: true,
    underMaintenance: false,
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  React.useEffect(() => {
    if (initialData) {
      setFormData({
        name: initialData.name || '',
        type: initialData.level || initialData.type || 'Standard',
        totalSeats: initialData.capacity || initialData.totalSeats || 100,
        rows: initialData.rows || 10,
        columns: initialData.columns || 10,
        active: initialData.status !== 'maintenance', // We default active to true if not maintenance
        underMaintenance: initialData.status === 'maintenance',
      });
    } else {
      setFormData({
        name: '',
        type: 'Standard',
        totalSeats: 100,
        rows: 10,
        columns: 10,
        active: true,
        underMaintenance: false,
      });
    }
  }, [initialData, isOpen]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    const checked = type === 'checkbox' ? (e.target as HTMLInputElement).checked : false;
    setFormData((prev) => ({ ...prev, [name]: type === 'checkbox' ? checked : value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim()) return addToast(t('adminRoomModal.nameRequired', 'Room Name is required'), 'error');

    setIsSubmitting(true);
    try {
      await onSubmit({
        ...formData,
        totalSeats: Number(formData.totalSeats),
        rows: Number(formData.rows),
        columns: Number(formData.columns),
      });
      addToast(
        initialData
          ? t('adminRoomModal.updateSuccess', { cinema: cinemaName, defaultValue: 'Room successfully updated for {{cinema}}!' })
          : t('adminRoomModal.addSuccess', { cinema: cinemaName, defaultValue: 'Room successfully added for {{cinema}}!' }),
        'success'
      );
      onClose();
    } catch (err: any) {
      addToast(err?.message || t('adminRoomModal.saveError', 'Failed to add room'), 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in">
      <div className="bg-surface-container-lowest w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        <div className="px-6 py-4 border-b border-surface-container flex items-center justify-between bg-surface-container-low/50">
          <h2 className="text-xl font-bold text-on-surface">
            {initialData
              ? t('adminRoomModal.editTitle', { cinema: cinemaName, defaultValue: 'Edit Room in {{cinema}}' })
              : t('adminRoomModal.addTitle', { cinema: cinemaName, defaultValue: 'Add Room to {{cinema}}' })}
          </h2>
          <button onClick={onClose} aria-label={t('common.close', 'Close')} className="text-on-surface-variant hover:text-error p-1 rounded-md">✕</button>
        </div>
        
        <div className="p-6">
          <form id="room-form" onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1">
              <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminRoomModal.roomName', 'Room Name')} <span className="text-error">*</span></label>
              <input required type="text" name="name" value={formData.name} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface outline-none focus:ring-1 focus:ring-primary" placeholder={t('adminRoomModal.namePlaceholder', 'Screen 1')} />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminRoomModal.techType', 'Technology Type')}</label>
              <select name="type" value={formData.type} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface outline-none focus:ring-1 focus:ring-primary">
                <option value="Standard">{t('adminRoomModal.typeStandard', 'Standard')}</option>
                <option value="3D">3D</option>
                <option value="IMAX">IMAX</option>
                <option value="4DX">4DX</option>
                <option value="VIP">VIP</option>
              </select>
            </div>

            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminRoomModal.rows', 'Rows')}</label>
                <input required type="number" name="rows" value={formData.rows} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface" />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminRoomModal.columns', 'Columns')}</label>
                <input required type="number" name="columns" value={formData.columns} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface" />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminRoomModal.totalSeats', 'Total Seats')}</label>
                <input required type="number" name="totalSeats" value={formData.totalSeats} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface" />
              </div>
            </div>

            <div className="space-y-2 mt-4">
              <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminRoomModal.roomStatus', 'Room Status')}</label>
              <div className="flex items-center gap-6">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" name="underMaintenance" checked={!formData.underMaintenance} onChange={() => setFormData(prev => ({...prev, underMaintenance: false, active: true}))} className="w-4 h-4 text-primary" />
                  <span className="text-sm font-semibold text-on-surface-variant">{t('adminRoomModal.operational', 'Operational')}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" name="underMaintenance" checked={formData.underMaintenance} onChange={() => setFormData(prev => ({...prev, underMaintenance: true, active: true}))} className="w-4 h-4 text-amber-500" />
                  <span className="text-sm font-semibold text-on-surface-variant">{t('adminRoomModal.underMaintenance', 'Under Maintenance')}</span>
                </label>
              </div>
            </div>
          </form>
        </div>
        
        <div className="px-6 py-4 border-t border-surface-container bg-surface-container-lowest flex justify-end gap-3">
          <button type="button" onClick={onClose} disabled={isSubmitting} className="px-4 py-2 rounded-lg font-bold text-sm text-on-surface-variant hover:bg-surface-container">{t('common.cancel', 'Cancel')}</button>
          <button type="submit" form="room-form" disabled={isSubmitting} className="px-6 py-2 rounded-lg font-bold text-sm bg-primary text-on-primary hover:opacity-90">
            {isSubmitting ? t('adminRoomModal.saving', 'Saving...') : t('adminRoomModal.saveRoom', 'Save Room')}
          </button>
        </div>
      </div>
    </div>
  );
};
