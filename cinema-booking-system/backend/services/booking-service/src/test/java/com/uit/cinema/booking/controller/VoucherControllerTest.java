package com.uit.cinema.booking.controller;

import com.uit.cinema.booking.entity.Voucher;
import com.uit.cinema.booking.repository.VoucherRepository;
import com.uit.cinema.core.exception.CustomException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.ResponseEntity;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class VoucherControllerTest {

    @Mock
    private VoucherRepository voucherRepository;

    @InjectMocks
    private VoucherController voucherController;

    @Test
    void updateVoucher_UpdatesMutableFieldsAndPreservesUsedCount() {
        Voucher existing = Voucher.builder()
                .id(7L)
                .code("OLD10")
                .discountType(Voucher.DiscountType.PERCENTAGE)
                .discountValue(BigDecimal.TEN)
                .usedCount(4)
                .usageLimit(20)
                .active(true)
                .build();

        LocalDateTime newValidUntil = LocalDateTime.of(2027, 1, 15, 23, 59);
        Voucher request = Voucher.builder()
                .code(" new20 ")
                .discountType(Voucher.DiscountType.FIXED_AMOUNT)
                .discountValue(BigDecimal.valueOf(50000))
                .maxDiscountAmount(null)
                .usageLimit(100)
                .validUntil(newValidUntil)
                .usedCount(0)
                .active(false)
                .build();

        when(voucherRepository.findById(7L)).thenReturn(Optional.of(existing));
        when(voucherRepository.save(any(Voucher.class))).thenAnswer(inv -> inv.getArgument(0));

        ResponseEntity<Voucher> response = voucherController.updateVoucher(7L, request);

        assertThat(response.getStatusCode().value()).isEqualTo(200);
        Voucher saved = response.getBody();
        assertThat(saved).isNotNull();
        assertThat(saved.getId()).isEqualTo(7L);
        assertThat(saved.getCode()).isEqualTo("NEW20");
        assertThat(saved.getDiscountType()).isEqualTo(Voucher.DiscountType.FIXED_AMOUNT);
        assertThat(saved.getDiscountValue()).isEqualByComparingTo("50000");
        assertThat(saved.getUsageLimit()).isEqualTo(100);
        assertThat(saved.getValidUntil()).isEqualTo(newValidUntil);
        assertThat(saved.isActive()).isFalse();
        assertThat(saved.getUsedCount()).isEqualTo(4);
        verify(voucherRepository).save(existing);
    }

    @Test
    void updateVoucher_WhenMissing_ThrowsNotFound() {
        when(voucherRepository.findById(99L)).thenReturn(Optional.empty());

        CustomException ex = assertThrows(
                CustomException.class,
                () -> voucherController.updateVoucher(99L, new Voucher())
        );

        assertThat(ex.getStatus().value()).isEqualTo(404);
        assertThat(ex.getErrorCode()).isEqualTo("VOUCHER_NOT_FOUND");
    }
}
