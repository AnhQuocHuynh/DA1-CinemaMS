import React, { useMemo, useState } from 'react';
import { Filter, Search } from 'lucide-react';
import { AdminLayout } from '../../components/admin/AdminLayout';
import { AdminPageHeader } from '../../components/admin/AdminPageHeader';
import { AdminTopBar } from '../../components/admin/AdminTopBar';
import { useAdminPricing } from '../../hooks/useAdminPricing';
import { VoucherModal } from '../../components/admin/modals/VoucherModal';
import { AdminVoucher } from '../../types/admin';
import { useTranslation } from 'react-i18next';

export const PricingAndVouchers: React.FC = () => {
  const { t } = useTranslation();
  const { vouchers, isLoading, addVoucher, updateVoucher, deleteVoucher } = useAdminPricing();
  const [isVoucherModalOpen, setIsVoucherModalOpen] = useState(false);
  const [selectedVoucher, setSelectedVoucher] = useState<AdminVoucher | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const filteredVouchers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return vouchers.filter((voucher) => {
      if (statusFilter !== 'all' && voucher.status !== statusFilter) return false;
      if (!q) return true;
      return (
        voucher.code.toLowerCase().includes(q) ||
        voucher.discount.toLowerCase().includes(q) ||
        voucher.status.toLowerCase().includes(q)
      );
    });
  }, [vouchers, searchQuery, statusFilter]);

  const handleAddVoucherClick = () => {
    setSelectedVoucher(null);
    setIsVoucherModalOpen(true);
  };

  const handleEditVoucherClick = (voucher: AdminVoucher) => {
    setSelectedVoucher(voucher);
    setIsVoucherModalOpen(true);
  };

  const handleDeleteVoucherClick = async (id: string | number) => {
    if (window.confirm(t('adminPricing.deleteConfirm', 'Are you sure you want to delete this voucher?'))) {
      await deleteVoucher(id);
    }
  };

  const handleVoucherSubmit = async (data: any) => {
    if (selectedVoucher) {
      await updateVoucher(selectedVoucher.id, data);
    } else {
      await addVoucher(data);
    }
  };

  return (
    <AdminLayout activeItemId="pricing">
      <AdminTopBar title={t('adminPricing.console', 'Admin Console')} searchPlaceholder={t('adminPricing.search', 'Search pricing rules...')} />
      <main className="p-6 md:p-10 min-h-screen">
        <AdminPageHeader
          title={t('adminPricing.title', 'Pricing & Vouchers')}
          subtitle={t('adminPricing.subtitle', 'Configure global ticket price and manage vouchers.')}
          actions={
            <>
              {/* <button className="bg-surface-container-highest text-primary font-bold px-6 py-3 rounded-md text-sm transition-all hover:bg-surface-container-high flex items-center gap-2">
                <Download className="w-4 h-4" />
                Download Report
              </button> */}
              <button onClick={handleAddVoucherClick} className="bg-primary text-on-primary font-bold px-6 py-3 rounded-md text-sm transition-all hover:opacity-90 shadow-lg shadow-primary/10">
                {t('adminPricing.createVoucher', '+ Create Voucher')}
              </button>
            </>
          }
        />

        {isLoading ? (
          <div className="text-center py-16 text-on-surface-variant">{t('adminPricing.loading', 'Loading pricing data...')}</div>
        ) : (
          <>
            <section className="bg-surface-container-low p-6 rounded-xl mt-12">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
                <div>
                  <h3 className="text-xl font-bold text-on-background">{t('adminPricing.inventory', 'Voucher Inventory')}</h3>
                  <p className="text-xs text-on-surface-variant font-medium">{t('adminPricing.inventoryDesc', 'Active promotional codes and redemption metrics')}</p>
                </div>
                <div className="flex gap-2">
                  <div className="bg-surface-container-lowest px-4 py-2 rounded flex items-center gap-2">
                    <Search className="w-4 h-4 text-on-surface-variant" />
                    <input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="bg-transparent border-none text-sm p-0 focus:ring-0 w-36 md:w-52 outline-none"
                      placeholder={t('adminPricing.searchCodes', 'Search codes...')}
                      type="search"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowFilters((v) => !v)}
                    aria-label={t('adminPricing.toggleFilters', 'Toggle voucher filters')}
                    aria-pressed={showFilters}
                    className={`p-2 rounded transition-colors ${
                      showFilters || statusFilter !== 'all'
                        ? 'bg-primary text-on-primary'
                        : 'bg-surface-container-lowest text-on-surface-variant hover:text-primary'
                    }`}
                  >
                    <Filter className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {(showFilters || statusFilter !== 'all') && (
                <div className="flex items-center gap-2 mb-6">
                  {(
                    [
                      { id: 'all', label: t('common.all', 'All') },
                      { id: 'active', label: t('adminPricing.active', 'Active') },
                      { id: 'inactive', label: t('adminPricing.inactive', 'Inactive') },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setStatusFilter(tab.id)}
                      className={`px-3 py-1 rounded-full text-xs font-bold transition-colors ${
                        statusFilter === tab.id
                          ? 'bg-primary text-on-primary'
                          : 'bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container-high'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="border-b border-outline-variant">
                    <tr>
                      <th className="pb-4 text-[10px] font-bold uppercase tracking-widest text-on-surface-variant px-4">{t('adminPricing.colCode', 'Code')}</th>
                      <th className="pb-4 text-[10px] font-bold uppercase tracking-widest text-on-surface-variant px-4">{t('adminPricing.colDiscount', 'Discount')}</th>
                      <th className="pb-4 text-[10px] font-bold uppercase tracking-widest text-on-surface-variant px-4">{t('adminPricing.colExpiry', 'Expiry')}</th>
                      <th className="pb-4 text-[10px] font-bold uppercase tracking-widest text-on-surface-variant px-4">{t('adminPricing.colUsage', 'Usage')}</th>
                      <th className="pb-4 text-[10px] font-bold uppercase tracking-widest text-on-surface-variant px-4">{t('adminPricing.colStatus', 'Status')}</th>
                      <th className="pb-4 text-[10px] font-bold uppercase tracking-widest text-on-surface-variant px-4 text-right">{t('adminPricing.colActions', 'Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredVouchers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 px-4 text-center text-sm text-on-surface-variant">
                          {t('adminPricing.emptyMatch', 'No vouchers match your search.')}
                        </td>
                      </tr>
                    ) : (
                      filteredVouchers.map((voucher) => {
                        const hasLimit = voucher.usageLimit !== null && voucher.usageLimit > 0;
                        const limitLabel = hasLimit
                          ? `${voucher.usageUsed}/${voucher.usageLimit}`
                          : `${voucher.usageUsed} / ∞`;
                        const usagePercent = hasLimit
                          ? Math.min(100, (voucher.usageUsed / voucher.usageLimit!) * 100)
                          : 0;

                        return (
                          <tr key={voucher.id} className="group hover:bg-surface-container-lowest transition-colors">
                            <td className="py-4 px-4">
                              <span className="font-mono font-bold text-primary bg-primary/5 px-2 py-1 rounded">
                                {voucher.code}
                              </span>
                            </td>
                            <td className="py-4 px-4 text-sm font-semibold">{voucher.discount}</td>
                            <td className="py-4 px-4 text-sm text-on-surface-variant">{voucher.expiry}</td>
                            <td className="py-4 px-4">
                              <div className="flex items-center gap-2">
                                {hasLimit && (
                                  <div className="w-24 h-1.5 bg-surface-container-high rounded-full overflow-hidden">
                                    <div className="h-full bg-primary" style={{ width: `${usagePercent}%` }}></div>
                                  </div>
                                )}
                                <span className="text-[10px] font-bold text-on-surface-variant">{limitLabel}</span>
                              </div>
                            </td>
                            <td className="py-4 px-4">
                              <span
                                className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${voucher.status === 'active'
                                  ? 'text-success bg-success-container'
                                  : 'text-on-surface-variant bg-surface-container'
                                  }`}
                              >
                                {voucher.status.toUpperCase()}
                              </span>
                            </td>
                            <td className="py-4 px-4 text-right space-x-3">
                              <button
                                onClick={() => handleEditVoucherClick(voucher)}
                                className="text-primary hover:underline transition-colors uppercase tracking-widest text-[10px] font-bold"
                              >
                                {t('adminPricing.edit', 'Edit')}
                              </button>
                              <button
                                onClick={() => handleDeleteVoucherClick(voucher.id)}
                                className="text-on-surface-variant hover:text-error transition-colors uppercase tracking-widest text-[10px] font-bold"
                              >
                                {t('adminPricing.delete', 'Delete')}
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
          </>
        )}
      </main>

      <VoucherModal
        isOpen={isVoucherModalOpen}
        onClose={() => {
          setIsVoucherModalOpen(false);
          setSelectedVoucher(null);
        }}
        onSubmit={handleVoucherSubmit}
        initialData={selectedVoucher}
      />
    </AdminLayout>
  );
};
