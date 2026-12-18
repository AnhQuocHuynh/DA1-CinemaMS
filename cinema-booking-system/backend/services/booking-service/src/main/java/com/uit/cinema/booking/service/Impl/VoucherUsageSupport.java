package com.uit.cinema.booking.service.Impl;

import com.uit.cinema.booking.entity.Order;
import com.uit.cinema.booking.repository.VoucherRepository;

final class VoucherUsageSupport {

    private VoucherUsageSupport() {
    }

    static void restoreVoucherUsage(VoucherRepository voucherRepository, Order order) {
        if (voucherRepository == null || order == null || order.getVoucherId() == null) {
            return;
        }
        voucherRepository.findById(order.getVoucherId())
            .ifPresent(voucher -> voucher.setUsedCount(Math.max(0, voucher.getUsedCount() - 1)));
    }
}
