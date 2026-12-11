import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../../contexts/ToastContext';
import { AdminVoucher } from '../../../types/admin';

const pad = (n: number) => String(n).padStart(2, '0');
const toDateTimeLocal = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

interface VoucherModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: any) => Promise<void>;
  initialData?: AdminVoucher | null;
}

const emptyFormData = {
  code: '',
  discountType: 'PERCENTAGE',
  discountValue: '',
  maxDiscountAmount: '',
  validFrom: '',
  validUntil: '',
  usageLimit: '',
  active: true,
};

export const VoucherModal: React.FC<VoucherModalProps> = ({ isOpen, onClose, onSubmit, initialData }) => {
  const { t } = useTranslation();
  const { addToast } = useToast();
  const [formData, setFormData] = useState(emptyFormData);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isEditing = Boolean(initialData);

  useEffect(() => {
    if (!isOpen) return;
    if (initialData) {
      setFormData({
        code: initialData.code || '',
        discountType: initialData.discountType || 'PERCENTAGE',
        discountValue:
          initialData.discountValue !== undefined && initialData.discountValue !== null
            ? String(initialData.discountValue)
            : '',
        maxDiscountAmount:
          initialData.maxDiscountAmount !== undefined && initialData.maxDiscountAmount !== null
            ? String(initialData.maxDiscountAmount)
            : '',
        validFrom: toDateTimeLocal(initialData.validFrom),
        validUntil: toDateTimeLocal(initialData.validUntil),
        usageLimit:
          initialData.usageLimit !== undefined && initialData.usageLimit !== null
            ? String(initialData.usageLimit)
            : '',
        active: initialData.status === 'active',
      });
    } else {
      setFormData(emptyFormData);
    }
  }, [initialData, isOpen]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    setFormData((prev) => ({ 
      ...prev, 
      [name]: type === 'checkbox' ? (e.target as HTMLInputElement).checked : value 
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.code.trim()) return addToast(t('adminVoucherModal.codeRequired', 'Code is required'), 'error');
    if (!formData.discountValue.trim() || isNaN(parseFloat(formData.discountValue))) return addToast(t('adminVoucherModal.discountNumberError', 'Discount amount must be a number'), 'error');

    setIsSubmitting(true);
    try {
      await onSubmit({
        code: formData.code.trim().toUpperCase(),
        discountType: formData.discountType,
        discountValue: parseFloat(formData.discountValue),
        maxDiscountAmount: formData.maxDiscountAmount ? parseFloat(formData.maxDiscountAmount) : null,
        usageLimit: formData.usageLimit ? parseInt(formData.usageLimit, 10) : null,
        validFrom: formData.validFrom ? new Date(formData.validFrom).toISOString() : null,
        validUntil: formData.validUntil ? new Date(formData.validUntil).toISOString() : null,
        active: formData.active,
      });
      addToast(
        isEditing
          ? t('adminVoucherModal.updateSuccess', 'Voucher successfully updated!')
          : t('adminVoucherModal.createSuccess', 'Voucher successfully created!'),
        'success'
      );
      setFormData(emptyFormData);
      onClose();
    } catch (err: any) {
      addToast(
        err?.response?.data?.message ||
          err?.message ||
          (isEditing
            ? t('adminVoucherModal.updateError', 'Failed to update voucher')
            : t('adminVoucherModal.createError', 'Failed to create voucher')),
        'error'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in">
      <div className="bg-surface-container-lowest w-full max-w-md rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        <div className="px-6 py-4 border-b border-surface-container flex items-center justify-between bg-surface-container-low/50">
          <h2 className="text-xl font-bold text-on-surface">{isEditing ? t('adminVoucherModal.editTitle', 'Edit Voucher') : t('adminVoucherModal.createTitle', 'Create Voucher')}</h2>
          <button onClick={onClose} aria-label={t('common.close', 'Close')} className="text-on-surface-variant hover:text-error p-1 rounded-md">✕</button>
        </div>
        
        <div className="p-6">
          <form id="voucher-form" onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1">
              <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminVoucherModal.voucherCode', 'Voucher Code')} <span className="text-error">*</span></label>
              <input required type="text" name="code" value={formData.code} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface outline-none focus:ring-1 focus:ring-primary uppercase" placeholder="SUMMER50" />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminVoucherModal.discountType', 'Discount Type')}</label>
                <select name="discountType" value={formData.discountType} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface outline-none focus:ring-1 focus:ring-primary">
                  <option value="PERCENTAGE">{t('adminVoucherModal.percentage', 'Percentage (%)')}</option>
                  <option value="FIXED_AMOUNT">{t('adminVoucherModal.fixedAmount', 'Fixed Amount (VND)')}</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminVoucherModal.value', 'Value')} <span className="text-error">*</span></label>
                <input
                  required
                  type="number"
                  step={formData.discountType === 'PERCENTAGE' ? '0.01' : '1000'}
                  name="discountValue"
                  value={formData.discountValue}
                  onChange={handleChange}
                  className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface outline-none focus:ring-1 focus:ring-primary"
                  placeholder={formData.discountType === 'PERCENTAGE' ? t('adminVoucherModal.valuePlaceholderPct', 'e.g. 20') : t('adminVoucherModal.valuePlaceholderFixed', 'e.g. 50000')}
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminVoucherModal.maxDiscount', 'Max Discount Amount (VND, Optional)')}</label>
              <input type="number" step="1000" name="maxDiscountAmount" value={formData.maxDiscountAmount} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface outline-none focus:ring-1 focus:ring-primary" placeholder={t('adminVoucherModal.maxDiscountPlaceholder', 'e.g. 100000')} />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminVoucherModal.validFrom', 'Valid From')}</label>
                <input type="datetime-local" name="validFrom" value={formData.validFrom} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface outline-none focus:ring-1 focus:ring-primary" />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminVoucherModal.validUntil', 'Valid Until')}</label>
                <input type="datetime-local" name="validUntil" value={formData.validUntil} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface outline-none focus:ring-1 focus:ring-primary" />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">{t('adminVoucherModal.usageLimit', 'Usage Limit')}</label>
              <input type="number" name="usageLimit" value={formData.usageLimit} onChange={handleChange} className="w-full bg-surface-container-highest border-none rounded-lg p-3 text-sm text-on-surface outline-none focus:ring-1 focus:ring-primary" placeholder={t('adminVoucherModal.usageLimitPlaceholder', 'Leave empty for unlimited')} />
            </div>

            <div className="space-y-1 flex items-center gap-3 pt-2">
              <input type="checkbox" id="activeVoucher" name="active" checked={formData.active} onChange={handleChange} className="w-4 h-4 text-primary rounded focus:ring-primary border-outline" />
              <label htmlFor="activeVoucher" className="text-sm font-semibold text-on-surface-variant cursor-pointer">{t('adminVoucherModal.activeLabel', 'Voucher is Active')}</label>
            </div>
          </form>
        </div>
        
        <div className="px-6 py-4 border-t border-surface-container bg-surface-container-lowest flex justify-end gap-3">
          <button type="button" onClick={onClose} disabled={isSubmitting} className="px-4 py-2 rounded-lg font-bold text-sm text-on-surface-variant hover:bg-surface-container">{t('common.cancel', 'Cancel')}</button>
          <button type="submit" form="voucher-form" disabled={isSubmitting} className="px-6 py-2 rounded-lg font-bold text-sm bg-primary text-on-primary hover:opacity-90">
            {isSubmitting
              ? isEditing
                ? t('adminVoucherModal.saving', 'Saving...')
                : t('adminVoucherModal.creating', 'Creating...')
              : isEditing
                ? t('adminVoucherModal.saveChanges', 'Save Changes')
                : t('adminVoucherModal.createVoucher', 'Create Voucher')}
          </button>
        </div>
      </div>
    </div>
  );
};
