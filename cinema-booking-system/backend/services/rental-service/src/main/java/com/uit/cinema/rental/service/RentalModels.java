package com.uit.cinema.rental.service;

import com.uit.cinema.rental.entity.RefundStatus;
import com.uit.cinema.rental.entity.RentalStatus;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

public final class RentalModels {

    private RentalModels() {
    }

    public record Actor(Long userId, String realmRole, Long cinemaId) {
        public boolean admin() {
            return "ADMIN".equalsIgnoreCase(realmRole);
        }

        public boolean staff() {
            return "STAFF".equalsIgnoreCase(realmRole);
        }

        public boolean staffOf(Long targetCinemaId) {
            return staff() && cinemaId != null && cinemaId.equals(targetCinemaId);
        }

        public boolean canManage(Long targetCinemaId) {
            return admin() || staffOf(targetCinemaId);
        }
    }

    public record Window(Long roomId, Long movieId, LocalDateTime startTime, LocalDateTime endTime) {
    }

    public record Quote(Long roomId, Long cinemaId, String roomName, LocalDateTime startTime, LocalDateTime endTime,
                        BigDecimal pricePerHour, int billedHours, BigDecimal totalAmount, boolean available,
                        String unavailableCode) {
    }

    public record RentalView(Long id, Long userId, Long cinemaId, Long roomId, Long movieId, LocalDateTime startTime,
                             LocalDateTime endTime, BigDecimal pricePerHour, BigDecimal totalAmount, RentalStatus status,
                             String paymentMethod, String decisionReason, LocalDateTime expiresAt,
                             BigDecimal refundAmount, RefundStatus refundStatus,
                             String customerName, String customerEmail) {
        public RentalView(Long id, Long userId, Long cinemaId, Long roomId, Long movieId, LocalDateTime startTime,
                          LocalDateTime endTime, BigDecimal pricePerHour, BigDecimal totalAmount, RentalStatus status,
                          String paymentMethod, String decisionReason, LocalDateTime expiresAt,
                          BigDecimal refundAmount, RefundStatus refundStatus) {
            this(id, userId, cinemaId, roomId, movieId, startTime, endTime, pricePerHour, totalAmount, status,
                paymentMethod, decisionReason, expiresAt, refundAmount, refundStatus, null, null);
        }
    }

    public record RoomRateItem(Long roomId, BigDecimal pricePerHour, boolean active) {
    }

    public record RoomRatesResponse(BigDecimal defaultPricePerHour, List<RoomRateItem> rates) {
    }

    public record BusySlot(String source, LocalDateTime startTime, LocalDateTime endTime, String status) {
    }

    public record Availability(Long roomId, LocalDateTime from, LocalDateTime to, BigDecimal pricePerHour,
                               List<BusySlot> busy) {
    }

    public record Report(long rentalCount, BigDecimal confirmedRevenue, List<Bucket> byRoom, List<Bucket> byDay) {
    }

    public record Bucket(String key, long count, BigDecimal confirmedRevenue) {
    }
}
