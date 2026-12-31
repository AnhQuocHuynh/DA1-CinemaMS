package com.uit.cinema.booking.controller;

import com.uit.cinema.booking.entity.Voucher;
import com.uit.cinema.booking.repository.VoucherRepository;
import com.uit.cinema.core.exception.CustomException;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/vouchers")
@RequiredArgsConstructor
public class VoucherController {

    private final VoucherRepository voucherRepository;

    @GetMapping
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<List<Voucher>> getAllVouchers() {
        return ResponseEntity.ok(voucherRepository.findAll());
    }

    @PostMapping
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<Voucher> createVoucher(@RequestBody Voucher voucher) {
        return ResponseEntity.ok(voucherRepository.save(voucher));
    }

    @PutMapping("/{id}")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<Voucher> updateVoucher(@PathVariable Long id, @RequestBody Voucher request) {
        Voucher existing = voucherRepository.findById(id)
            .orElseThrow(() -> new CustomException("Voucher not found", HttpStatus.NOT_FOUND, "VOUCHER_NOT_FOUND"));

        if (request.getCode() != null && !request.getCode().isBlank()) {
            existing.setCode(request.getCode().trim().toUpperCase());
        }
        existing.setDiscountType(request.getDiscountType());
        existing.setDiscountValue(request.getDiscountValue());
        existing.setMaxDiscountAmount(request.getMaxDiscountAmount());
        existing.setUsageLimit(request.getUsageLimit());
        existing.setValidFrom(request.getValidFrom());
        existing.setValidUntil(request.getValidUntil());
        existing.setActive(request.isActive());

        return ResponseEntity.ok(voucherRepository.save(existing));
    }

    @GetMapping("/validate/{code}")
    public ResponseEntity<Voucher> validateVoucher(@PathVariable String code) {
        return voucherRepository.findByCodeAndActiveTrue(code)
            .map(ResponseEntity::ok)
            .orElse(ResponseEntity.notFound().build());
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<Void> deleteVoucher(@PathVariable Long id) {
        voucherRepository.deleteById(id);
        return ResponseEntity.noContent().build();
    }
}
