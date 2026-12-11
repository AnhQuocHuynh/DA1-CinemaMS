package com.uit.cinema.booking.service.Impl;

import com.uit.cinema.booking.dto.request.StaffCounterBookingRequest;
import com.uit.cinema.booking.dto.response.OrderResponse;
import com.uit.cinema.booking.dto.response.StaffBookingListItemResponse;
import com.uit.cinema.booking.dto.response.StaffBookingValidationResponse;
import com.uit.cinema.booking.dto.response.StaffDashboardSummaryResponse;
import com.uit.cinema.booking.dto.response.StaffValidationStatsResponse;
import com.uit.cinema.booking.entity.Order;
import com.uit.cinema.booking.entity.Ticket;
import com.uit.cinema.booking.entity.Voucher;
import com.uit.cinema.booking.mapper.OrderResponseMapper;
import com.uit.cinema.booking.outbox.BookingOutboxEventWriter;
import com.uit.cinema.booking.repository.OrderRepository;
import com.uit.cinema.booking.repository.TicketRepository;
import com.uit.cinema.booking.repository.VoucherRepository;
import com.uit.cinema.booking.security.AuthenticatedUserIdResolver;
import com.uit.cinema.booking.service.StaffBookingService;
import com.uit.cinema.booking.service.TicketGenerationService;
import com.uit.cinema.core.exception.CustomException;
import com.uit.cinema.facility.service.FacilityReadService;
import com.uit.cinema.facility.service.contract.FacilityRoomView;
import com.uit.cinema.showtime.service.SeatReservationService;
import com.uit.cinema.showtime.service.contract.SeatBookingRequest;
import com.uit.cinema.showtime.service.contract.SeatBookingResult;
import com.uit.cinema.showtime.service.contract.SeatReleaseRequest;
import com.uit.cinema.showtime.service.contract.SeatView;
import com.uit.cinema.showtime.service.contract.ShowtimeScheduleView;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

@Slf4j
@Service
@RequiredArgsConstructor
public class StaffBookingServiceImpl implements StaffBookingService {

    private final OrderRepository orderRepository;
    private final TicketRepository ticketRepository;
    private final VoucherRepository voucherRepository;
    private final SeatReservationService seatReservationService;
    private final TicketGenerationService ticketGenerationService;
    private final BookingOutboxEventWriter bookingOutboxEventWriter;
    private final OrderResponseMapper orderResponseMapper;
    private final FacilityReadService facilityReadService;
    private final AuthenticatedUserIdResolver authenticatedUserIdResolver;

    @Override
    @Transactional
    public OrderResponse createCounterBooking(StaffCounterBookingRequest request, Long staffId) {
        if (request.getSeatIds() == null || request.getSeatIds().isEmpty()) {
            throw new CustomException("Seat list is empty", HttpStatus.BAD_REQUEST, "SEAT_LIST_EMPTY");
        }

        Long userId = (request.getUserId() != null && request.getUserId() > 0)
                ? request.getUserId()
                : Order.ANONYMOUS_USER_ID;

        ShowtimeScheduleView showtime = seatReservationService.getSchedule(request.getShowtimeId());

        Optional<Long> staffCinemaId = authenticatedUserIdResolver.currentStaffCinemaId();
        if (staffCinemaId.isPresent() && showtime.roomId() != null) {
            optional(facilityReadService.findRoom(showtime.roomId()))
                    .map(FacilityRoomView::cinemaId)
                    .filter(cinemaId -> !staffCinemaId.get().equals(cinemaId))
                    .ifPresent(cinemaId -> {
                        throw new CustomException(
                                "Showtime belongs to a different cinema branch",
                                HttpStatus.FORBIDDEN,
                                "STAFF_CINEMA_MISMATCH"
                        );
                    });
        }

        SeatBookingResult bookingResult = seatReservationService.confirmHeldSeats(
                new SeatBookingRequest(staffId, request.getShowtimeId(), request.getSeatIds())
        );

        try {
            BigDecimal total = bookingResult.seats().stream()
                    .map(SeatView::price)
                    .reduce(BigDecimal.ZERO, BigDecimal::add);

            BigDecimal discount = BigDecimal.ZERO;
            Long voucherId = null;
            String voucherCode = request.getVoucherCode();
            if (voucherCode != null && !voucherCode.isBlank()) {
                Voucher voucher = voucherRepository.findByCodeAndActiveTrue(voucherCode)
                        .orElseThrow(() -> new CustomException("Invalid voucher", HttpStatus.BAD_REQUEST, "INVALID_VOUCHER"));
                validateVoucher(voucher, userId);
                discount = calculateDiscount(voucher, total);
                voucher.setUsedCount(voucher.getUsedCount() + 1);
                voucherId = voucher.getId();
            }

            BigDecimal finalAmount = total.subtract(discount).max(BigDecimal.ZERO);
            String paymentMethod = (request.getPaymentMethod() != null && !request.getPaymentMethod().isBlank())
                    ? request.getPaymentMethod().toUpperCase()
                    : "CASH";

            Order order = Order.builder()
                    .userId(userId)
                    .showtimeId(request.getShowtimeId())
                    .customerName(request.getCustomerName())
                    .customerPhone(request.getCustomerPhone())
                    .salesChannel(Order.SalesChannel.COUNTER)
                    .createdByStaffId(staffId)
                    .seatIdsSnapshot(joinSeatIds(request.getSeatIds()))
                    .voucherId(voucherId)
                    .totalAmount(total)
                    .discountAmount(discount)
                    .finalAmount(finalAmount)
                    .status(Order.OrderStatus.PAID)
                    .paymentMethod(paymentMethod)
                    .paymentTransactionId("COUNTER-" + UUID.randomUUID())
                    .build();

            Order savedOrder = orderRepository.save(order);

            Map<Long, SeatView> seatsById = bookingResult.seats().stream()
                    .collect(Collectors.toMap(SeatView::seatId, Function.identity(), (a, b) -> a));

            for (Long seatId : request.getSeatIds()) {
                SeatView seat = seatsById.get(seatId);
                Ticket ticket = Ticket.builder()
                        .order(savedOrder)
                        .showtimeSeatId(seatId)
                        .price(seat != null ? seat.price() : BigDecimal.ZERO)
                        .status(Ticket.TicketStatus.VALID)
                        .build();
                ticketGenerationService.generateTicket(ticket);
            }

            bookingOutboxEventWriter.orderPaid(savedOrder, showtime, request.getSeatIds().size());
            log.info("Staff {} created counter order {} for showtime {}, total: {}",
                    staffId, savedOrder.getId(), request.getShowtimeId(), finalAmount);

            return orderResponseMapper.toResponse(savedOrder);
        } catch (RuntimeException ex) {
            log.error("Counter booking failed, compensating booked seats for showtime {}: {}",
                    request.getShowtimeId(), ex.getMessage(), ex);
            try {
                seatReservationService.releaseBookedSeats(
                        new SeatReleaseRequest(request.getShowtimeId(), request.getSeatIds())
                );
            } catch (Exception releaseEx) {
                log.error("Failed to release booked seats during compensation: {}", releaseEx.getMessage(), releaseEx);
            }
            throw ex;
        }
    }

    @Override
    @Transactional(readOnly = true)
    public StaffDashboardSummaryResponse getStaffDashboardSummary() {
        LocalDate today = LocalDate.now();
        LocalDateTime startOfDay = today.atStartOfDay();
        LocalDateTime endOfDay = today.atTime(LocalTime.MAX);
        LocalDate yesterday = today.minusDays(1);
        LocalDateTime yesterdayStart = yesterday.atStartOfDay();
        LocalDateTime yesterdayEnd = yesterday.atTime(LocalTime.MAX);

        Optional<Long> staffCinemaId = authenticatedUserIdResolver.currentStaffCinemaId();

        long todayBookings;
        long yesterdayBookings;
        long totalTicketsSold;
        long yesterdayTicketsSold;
        List<Order> todayOrders;

        if (staffCinemaId.isEmpty()) {
            todayBookings = orderRepository.countByCreatedAtBetween(startOfDay, endOfDay);
            yesterdayBookings = orderRepository.countByCreatedAtBetween(yesterdayStart, yesterdayEnd);
            totalTicketsSold = ticketRepository.countByCreatedAtBetween(startOfDay, endOfDay);
            yesterdayTicketsSold = ticketRepository.countByCreatedAtBetween(yesterdayStart, yesterdayEnd);
            todayOrders = orderRepository.findByCreatedAtBetweenOrderByCreatedAtDesc(startOfDay, endOfDay);
        } else {
            Map<Long, Optional<Long>> showtimeCinemaCache = new HashMap<>();
            todayOrders = filterOrdersByCinema(
                    orderRepository.findByCreatedAtBetweenOrderByCreatedAtDesc(startOfDay, endOfDay),
                    staffCinemaId,
                    showtimeCinemaCache
            );
            List<Order> yesterdayOrders = filterOrdersByCinema(
                    orderRepository.findByCreatedAtBetweenOrderByCreatedAtDesc(yesterdayStart, yesterdayEnd),
                    staffCinemaId,
                    showtimeCinemaCache
            );
            todayBookings = todayOrders.size();
            yesterdayBookings = yesterdayOrders.size();
            totalTicketsSold = countTicketsForOrders(todayOrders);
            yesterdayTicketsSold = countTicketsForOrders(yesterdayOrders);
        }

        Map<Integer, Long> hourCounts = todayOrders.stream()
                .filter(o -> o.getCreatedAt() != null)
                .collect(Collectors.groupingBy(o -> o.getCreatedAt().getHour(), Collectors.counting()));

        String peakHour = hourCounts.entrySet().stream()
                .max(Map.Entry.comparingByValue())
                .map(e -> String.format("%02d:00 - %02d:00", e.getKey(), (e.getKey() + 1) % 24))
                .orElse("N/A");

        return StaffDashboardSummaryResponse.builder()
                .todayBookings(todayBookings)
                .totalTicketsSold(totalTicketsSold)
                .peakHour(peakHour)
                .bookingsDelta(todayBookings - yesterdayBookings)
                .ticketsDelta(totalTicketsSold - yesterdayTicketsSold)
                .build();
    }

    @Override
    @Transactional(readOnly = true)
    public List<StaffBookingListItemResponse> getTodayBookings(int limit) {
        LocalDate today = LocalDate.now();
        LocalDateTime startOfDay = today.atStartOfDay();
        LocalDateTime endOfDay = today.atTime(LocalTime.MAX);

        Optional<Long> staffCinemaId = authenticatedUserIdResolver.currentStaffCinemaId();
        List<Order> todayOrders = filterOrdersByCinema(
                orderRepository.findByCreatedAtBetweenOrderByCreatedAtDesc(startOfDay, endOfDay),
                staffCinemaId,
                new HashMap<>()
        );

        return todayOrders.stream()
                .limit(limit > 0 ? limit : 10)
                .map(order -> {
                    OrderResponse orderRes = orderResponseMapper.toResponse(order);
                    String customer = (order.getCustomerName() != null && !order.getCustomerName().isBlank())
                            ? order.getCustomerName()
                            : (order.getUserId() != null && order.getUserId() > 0 ? "Customer #" + order.getUserId() : "Walk-in Guest");
                    String time = order.getCreatedAt() != null
                            ? order.getCreatedAt().format(DateTimeFormatter.ofPattern("HH:mm"))
                            : "";
                    String showtimeStr = orderRes.getStartTime() != null
                            ? orderRes.getStartTime().format(DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm"))
                            : "N/A";
                    String status = switch (order.getStatus()) {
                        case PAID -> "confirmed";
                        case PENDING -> "pending";
                        default -> "cancelled";
                    };
                    return StaffBookingListItemResponse.builder()
                            .id("#BK-" + order.getId())
                            .customer(customer)
                            .customerName(customer)
                            .movieTitle(orderRes.getDisplayTitle() != null ? orderRes.getDisplayTitle() : "Movie #" + order.getShowtimeId())
                            .time(time)
                            .showtime(showtimeStr)
                            .seats(orderRes.getSeatIds() != null ? orderRes.getSeatIds().size() : 0)
                            .status(status)
                            .build();
                })
                .toList();
    }

    @Override
    @Transactional(readOnly = true)
    public StaffValidationStatsResponse getValidationStats() {
        LocalDate today = LocalDate.now();
        LocalDateTime startOfDay = today.atStartOfDay();
        LocalDateTime endOfDay = today.atTime(LocalTime.MAX);
        LocalDate yesterday = today.minusDays(1);
        LocalDateTime yesterdayStart = yesterday.atStartOfDay();
        LocalDateTime yesterdayEnd = yesterday.atTime(LocalTime.MAX);

        Optional<Long> staffCinemaId = authenticatedUserIdResolver.currentStaffCinemaId();

        long totalValidated;
        long yesterdayValidated;
        long totalBookings;
        long pendingCheckIns;
        long expiredTickets;

        if (staffCinemaId.isEmpty()) {
            totalValidated = ticketRepository.countByCreatedAtBetweenAndStatus(startOfDay, endOfDay, Ticket.TicketStatus.CHECKED_IN);
            yesterdayValidated = ticketRepository.countByCreatedAtBetweenAndStatus(yesterdayStart, yesterdayEnd, Ticket.TicketStatus.CHECKED_IN);
            totalBookings = orderRepository.countByCreatedAtBetween(startOfDay, endOfDay);
            pendingCheckIns = ticketRepository.countByCreatedAtBetweenAndStatus(startOfDay, endOfDay, Ticket.TicketStatus.VALID);
            expiredTickets = ticketRepository.countByCreatedAtBetweenAndStatus(startOfDay, endOfDay, Ticket.TicketStatus.EXPIRED);
        } else {
            Map<Long, Optional<Long>> showtimeCinemaCache = new HashMap<>();
            List<Order> todayOrders = filterOrdersByCinema(
                    orderRepository.findByCreatedAtBetweenOrderByCreatedAtDesc(startOfDay, endOfDay),
                    staffCinemaId,
                    showtimeCinemaCache
            );
            List<Order> yesterdayOrders = filterOrdersByCinema(
                    orderRepository.findByCreatedAtBetweenOrderByCreatedAtDesc(yesterdayStart, yesterdayEnd),
                    staffCinemaId,
                    showtimeCinemaCache
            );
            totalValidated = countTicketsForOrdersByStatus(todayOrders, Ticket.TicketStatus.CHECKED_IN);
            yesterdayValidated = countTicketsForOrdersByStatus(yesterdayOrders, Ticket.TicketStatus.CHECKED_IN);
            pendingCheckIns = countTicketsForOrdersByStatus(todayOrders, Ticket.TicketStatus.VALID);
            expiredTickets = countTicketsForOrdersByStatus(todayOrders, Ticket.TicketStatus.EXPIRED);
            totalBookings = todayOrders.size();
        }

        long validatedDelta = totalValidated - yesterdayValidated;
        int validatedDeltaPercent = yesterdayValidated == 0
                ? (totalValidated > 0 ? 100 : 0)
                : (int) Math.round(validatedDelta * 100.0 / yesterdayValidated);

        return StaffValidationStatsResponse.builder()
                .totalValidated(totalValidated)
                .pendingCheckIns(pendingCheckIns)
                .expiredTickets(expiredTickets)
                .totalBookings(totalBookings)
                .validatorsOnline(1)
                .validatedDelta(validatedDelta)
                .validatedDeltaPercent(validatedDeltaPercent)
                .build();
    }

    @Override
    @Transactional(readOnly = true)
    public List<StaffBookingValidationResponse> getValidationBookings(int limit) {
        Optional<Long> staffCinemaId = authenticatedUserIdResolver.currentStaffCinemaId();
        List<Order> paidOrders = filterOrdersByCinema(
                orderRepository.findByStatusOrderByCreatedAtDesc(Order.OrderStatus.PAID),
                staffCinemaId,
                new HashMap<>()
        );

        List<Order> limitedOrders = paidOrders.stream()
                .limit(limit > 0 ? limit : 20)
                .toList();
        Map<Long, ShowtimeScheduleView> scheduleById = fetchSchedulesSafely(
                limitedOrders.stream().map(Order::getShowtimeId).toList()
        );
        LocalDateTime now = LocalDateTime.now();

        return limitedOrders.stream()
                .map(order -> {
                    OrderResponse orderRes = orderResponseMapper.toResponse(order);
                    String customer = (order.getCustomerName() != null && !order.getCustomerName().isBlank())
                            ? order.getCustomerName()
                            : (order.getUserId() != null && order.getUserId() > 0 ? "Customer #" + order.getUserId() : "Walk-in Guest");
                    String showtimeStr = orderRes.getStartTime() != null
                            ? orderRes.getStartTime().format(DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm"))
                            : "N/A";
                    String status = resolveValidationStatus(order, orderRes, scheduleById.get(order.getShowtimeId()), now);
                    return StaffBookingValidationResponse.builder()
                            .id("#BK-" + order.getId())
                            .customerName(customer)
                            .movieTitle(orderRes.getDisplayTitle() != null ? orderRes.getDisplayTitle() : "Showtime #" + order.getShowtimeId())
                            .showtime(showtimeStr)
                            .status(status)
                            .build();
                })
                .toList();
    }

    private Map<Long, ShowtimeScheduleView> fetchSchedulesSafely(List<Long> showtimeIds) {
        if (showtimeIds == null || showtimeIds.isEmpty()) {
            return Map.of();
        }
        try {
            List<ShowtimeScheduleView> schedules = seatReservationService.findSchedules(showtimeIds);
            if (schedules == null || schedules.isEmpty()) {
                return Map.of();
            }
            return schedules.stream()
                    .filter(s -> s != null && s.showtimeId() != null)
                    .collect(Collectors.toMap(ShowtimeScheduleView::showtimeId, Function.identity(), (a, b) -> a));
        } catch (RuntimeException ex) {
            log.warn("Could not batch-fetch showtime schedules for validation list: {}", ex.getMessage());
            return Map.of();
        }
    }

    private String resolveValidationStatus(
            Order order,
            OrderResponse orderRes,
            ShowtimeScheduleView schedule,
            LocalDateTime now
    ) {
        List<Ticket.TicketStatus> statuses = (order.getTickets() != null && !order.getTickets().isEmpty())
                ? order.getTickets().stream().map(Ticket::getStatus).filter(java.util.Objects::nonNull).toList()
                : (orderRes.getTickets() != null
                        ? orderRes.getTickets().stream().map(OrderResponse.OrderTicketResponse::getStatus).filter(java.util.Objects::nonNull).toList()
                        : List.of());

        boolean showtimeEnded = isShowtimeEnded(schedule, orderRes, now);

        if (statuses.contains(Ticket.TicketStatus.VALID)) {
            return showtimeEnded ? "expired" : "pending";
        }
        if (statuses.contains(Ticket.TicketStatus.CHECKED_IN)) {
            return "validated";
        }
        if (statuses.contains(Ticket.TicketStatus.EXPIRED)) {
            return "expired";
        }
        if (statuses.contains(Ticket.TicketStatus.REFUNDED) || statuses.contains(Ticket.TicketStatus.CANCELLED)) {
            return "cancelled";
        }
        return showtimeEnded ? "expired" : "pending";
    }

    private boolean isShowtimeEnded(ShowtimeScheduleView schedule, OrderResponse orderRes, LocalDateTime now) {
        if (schedule != null) {
            if ("ENDED".equalsIgnoreCase(schedule.status()) || "CANCELLED".equalsIgnoreCase(schedule.status())) {
                return true;
            }
            if (schedule.endTime() != null && now.isAfter(schedule.endTime())) {
                return true;
            }
        }
        return orderRes != null && orderRes.getEndTime() != null && now.isAfter(orderRes.getEndTime());
    }

    private List<Order> filterOrdersByCinema(
            List<Order> orders,
            Optional<Long> staffCinemaId,
            Map<Long, Optional<Long>> showtimeCinemaCache
    ) {
        if (staffCinemaId.isEmpty() || orders == null || orders.isEmpty()) {
            return orders != null ? orders : List.of();
        }
        Long targetCinemaId = staffCinemaId.get();
        return orders.stream()
                .filter(order -> resolveCinemaIdForShowtime(order.getShowtimeId(), showtimeCinemaCache)
                        .map(targetCinemaId::equals)
                        .orElse(false))
                .toList();
    }

    private Optional<Long> resolveCinemaIdForShowtime(
            Long showtimeId,
            Map<Long, Optional<Long>> showtimeCinemaCache
    ) {
        if (showtimeId == null) {
            return Optional.empty();
        }
        return showtimeCinemaCache.computeIfAbsent(showtimeId, id ->
                optional(seatReservationService.findSchedule(id))
                        .flatMap(schedule -> optional(facilityReadService.findRoom(schedule.roomId())))
                        .map(FacilityRoomView::cinemaId)
        );
    }

    private long countTicketsForOrders(List<Order> orders) {
        if (orders == null || orders.isEmpty()) {
            return 0L;
        }
        List<Long> orderIds = orders.stream().map(Order::getId).filter(java.util.Objects::nonNull).toList();
        return orderIds.isEmpty() ? 0L : ticketRepository.countByOrderIdIn(orderIds);
    }

    private long countTicketsForOrdersByStatus(List<Order> orders, Ticket.TicketStatus status) {
        if (orders == null || orders.isEmpty()) {
            return 0L;
        }
        List<Long> orderIds = orders.stream().map(Order::getId).filter(java.util.Objects::nonNull).toList();
        return orderIds.isEmpty() ? 0L : ticketRepository.countByOrderIdInAndStatus(orderIds, status);
    }

    private <T> Optional<T> optional(Optional<T> value) {
        return value != null ? value : Optional.empty();
    }

    private void validateVoucher(Voucher voucher, Long userId) {
        LocalDateTime now = LocalDateTime.now();
        if (voucher.getValidUntil() != null && now.isAfter(voucher.getValidUntil())) {
            throw new CustomException("Voucher expired", HttpStatus.BAD_REQUEST, "VOUCHER_EXPIRED");
        }
        if (voucher.getUsageLimit() != null && voucher.getUsedCount() >= voucher.getUsageLimit()) {
            throw new CustomException("Voucher exhausted", HttpStatus.BAD_REQUEST, "VOUCHER_EXHAUSTED");
        }

        if (userId != null && !userId.equals(Order.ANONYMOUS_USER_ID)) {
            boolean alreadyUsed = orderRepository.existsByUserIdAndVoucherIdAndStatusIn(
                    userId,
                    voucher.getId(),
                    List.of(Order.OrderStatus.PENDING, Order.OrderStatus.PAID)
            );
            if (alreadyUsed) {
                throw new CustomException("You have already used this voucher", HttpStatus.BAD_REQUEST, "VOUCHER_ALREADY_USED");
            }
        }
    }

    private BigDecimal calculateDiscount(Voucher voucher, BigDecimal total) {
        BigDecimal discount = switch (voucher.getDiscountType()) {
            case PERCENTAGE -> total.multiply(voucher.getDiscountValue()).divide(BigDecimal.valueOf(100));
            case FIXED_AMOUNT -> voucher.getDiscountValue();
        };
        if (voucher.getMaxDiscountAmount() != null) {
            discount = discount.min(voucher.getMaxDiscountAmount());
        }
        return discount.min(total);
    }

    private String joinSeatIds(List<Long> seatIds) {
        return seatIds.stream().map(String::valueOf).collect(Collectors.joining(","));
    }
}
