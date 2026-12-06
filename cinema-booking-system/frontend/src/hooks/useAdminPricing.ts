import { useEffect, useState } from 'react';
import { adminService } from '../services/adminService';
import { AdminVoucher } from '../types/admin';

export const useAdminPricing = () => {
  const [vouchers, setVouchers] = useState<AdminVoucher[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const loadPricing = async () => {
    setIsLoading(true);
    try {
      const voucherData = await adminService.getVouchers();
      setVouchers(voucherData);
    } catch (error) {
      console.error('Failed to load pricing data:', error);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadPricing();
  }, []);

  const addVoucher = async (data: any) => {
    await adminService.createVoucher(data);
    await loadPricing();
  };

  const updateVoucher = async (id: number | string, data: any) => {
    await adminService.updateVoucher(id, data);
    await loadPricing();
  };

  const deleteVoucher = async (id: number | string) => {
    await adminService.deleteVoucher(id);
    await loadPricing();
  };

  return { vouchers, isLoading, refetchPricing: loadPricing, addVoucher, updateVoucher, deleteVoucher };
};
