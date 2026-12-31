package com.uit.cinema.showtime.service;

import com.uit.cinema.core.exception.CustomException;
import com.uit.cinema.showtime.entity.Showtime;
import com.uit.cinema.showtime.entity.ShowtimeSeat;
import com.uit.cinema.showtime.repository.ShowtimeRepository;
import com.uit.cinema.showtime.repository.ShowtimeSeatRepository;
import com.uit.cinema.showtime.service.contract.SeatBookingRequest;
import com.uit.cinema.showtime.service.contract.SeatBookingResult;
import com.uit.cinema.showtime.service.contract.SeatHoldValidationResult;
import com.uit.cinema.showtime.service.contract.SeatReleaseRequest;
import com.uit.cinema.showtime.service.contract.SeatStatusChangeEvent;
import com.uit.cinema.showtime.service.contract.SeatView;
import com.uit.cinema.showtime.service.contract.ShowtimeScheduleView;
import com.uit.cinema.showtime.service.contract.ShowtimeSeatView;
import com.uit.cinema.showtime.service.contract.ShowtimeSeatsUpdatedEvent;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

@Slf4j
@Service
@RequiredArgsConstructor
public class SeatReservationServiceImpl implements SeatReservationService {

    private final ShowtimeSeatRepository showtimeSeatRepository;
    private final ShowtimeRepository showtimeRepository;
    private final RedisTemplate<String, Object> redisTemplate;
    private final SeatRealtimePublisher seatRealtimePublisher;

    @Override
    @Transactional(readOnly = true)
    public SeatHoldValidationResult validateHeldSeats(SeatBookingRequest request) {
        validateRequest(request);
        assertShowtimeActiveForReservation(request.showtimeId());
        List<ShowtimeSeat> seats = loadAndValidateSeats(
            request.showtimeId(),
            request.seatIds(),
            ShowtimeSeat.SeatStatus.HELD,
            "Seat is not in HELD status",
            "SEAT_NOT_HELD"
        );
        validateHoldOwners(request, seats, "Seat hold is invalid or expired", "SEAT_HOLD_INVALID");
        return toValidationResult(seats);
    }

    @Override
    @Transactional(readOnly = true)
    public SeatHoldValidationResult validateAvailableSeats(SeatBookingRequest request) {
        validateRequest(request);
        assertShowtimeActiveForReservation(request.showtimeId());
        List<ShowtimeSeat> seats = loadAndValidateSeats(
            request.showtimeId(),
            request.seatIds(),
            ShowtimeSeat.SeatStatus.AVAILABLE,
            "Seat is not available",
            "SEAT_NOT_AVAILABLE"
        );
        return toValidationResult(seats);
    }

    @Override
    @Transactional
    public SeatBookingResult confirmHeldSeats(SeatBookingRequest request) {
        validateRequest(request);
        if (request.userId() == null) {
            throw new CustomException("Seat hold owner is required", HttpStatus.BAD_REQUEST, "SEAT_HOLD_OWNER_REQUIRED");
        }
        assertShowtimeActiveForReservation(request.showtimeId());
        List<ShowtimeSeat> seats = loadAndValidateSeats(request.showtimeId(), request.seatIds(), null, null, null);
        String requesterId = String.valueOf(request.userId());

        // Paid seats are confirmed when the requester still owns the hold (Redis, or the database hold when
        // Redis is unavailable). If no active hold exists the seat is soft-locked for the requester in Redis
        // (when reachable) and confirmed as a fallback, since the customer has already paid.
        // A seat that is BOOKED or actively held by someone else is never taken.
        List<ShowtimeSeat> expiredHoldSeats = new ArrayList<>();
        boolean redisAvailable = true;
        Instant now = Instant.now();
        for (ShowtimeSeat seat : seats) {
            if (seat.getStatus() == ShowtimeSeat.SeatStatus.BOOKED) {
                throw seatAlreadyTaken(seat.getId());
            }
            Object holder = null;
            if (redisAvailable) {
                try {
                    holder = redisTemplate.opsForValue().get(SeatHoldPolicy.holdKey(request.showtimeId(), seat.getId()));
                } catch (DataAccessException exception) {
                    redisAvailable = false;
                    log.warn("Redis unavailable while confirming seat {}. Using the database hold.", seat.getId());
                }
            }
            if (holder != null) {
                if (!requesterId.equals(String.valueOf(holder))) {
                    throw seatAlreadyTaken(seat.getId());
                }
                continue;
            }
            if (SeatHoldPolicy.ownedActiveHold(seat, request.userId(), now)) {
                continue;
            }
            if (SeatHoldPolicy.blocksNewHolder(seat, request.userId(), now)) {
                throw seatAlreadyTaken(seat.getId());
            }
            expiredHoldSeats.add(seat);
        }
        if (redisAvailable) {
            softLockExpiredHolds(request, expiredHoldSeats, requesterId);
        }

        for (ShowtimeSeat seat : seats) {
            seat.setStatus(ShowtimeSeat.SeatStatus.BOOKED);
            seat.setHeldByUserId(null);
            seat.setHoldExpiresAt(null);
        }
        showtimeSeatRepository.saveAll(seats);
        deleteHoldKeysAfterCommit(request.showtimeId(), request.seatIds());
        publishSeatChanges(
            request.showtimeId(),
            request.seatIds().stream()
                .map(seatId -> new SeatStatusChangeEvent(seatId, "sold", null, null))
                .toList(),
            "BOOKED"
        );

        log.info("Confirmed {} held seats as BOOKED for showtime {}", seats.size(), request.showtimeId());
        return new SeatBookingResult(request.showtimeId(), request.seatIds(), seats.size(), toSeatViews(seats));
    }

    @Override
    @Transactional
    public SeatBookingResult bookAvailableSeats(SeatBookingRequest request) {
        validateRequest(request);
        assertShowtimeActiveForReservation(request.showtimeId());
        List<ShowtimeSeat> seats = loadAndValidateSeats(
            request.showtimeId(),
            request.seatIds(),
            ShowtimeSeat.SeatStatus.AVAILABLE,
            "Seat is not available",
            "SEAT_NOT_AVAILABLE"
        );

        for (ShowtimeSeat seat : seats) {
            seat.setStatus(ShowtimeSeat.SeatStatus.BOOKED);
        }
        showtimeSeatRepository.saveAll(seats);
        publishSeatChanges(
            request.showtimeId(),
            request.seatIds().stream()
                .map(seatId -> new SeatStatusChangeEvent(seatId, "sold", null, null))
                .toList(),
            "BOOKED"
        );

        log.info("Direct-booked {} available seats for showtime {}", seats.size(), request.showtimeId());
        return new SeatBookingResult(request.showtimeId(), request.seatIds(), seats.size(), toSeatViews(seats));
    }

    @Override
    @Transactional
    public void releaseHeldSeats(SeatBookingRequest request) {
        validateRequest(request);
        List<ShowtimeSeat> seats = loadAndValidateSeats(request.showtimeId(), request.seatIds(), null, null, null);

        List<Long> releasedSeatIds = new ArrayList<>();
        for (ShowtimeSeat seat : seats) {
            if (seat.getStatus() == ShowtimeSeat.SeatStatus.HELD) {
                seat.setStatus(ShowtimeSeat.SeatStatus.AVAILABLE);
                seat.setHeldByUserId(null);
                seat.setHoldExpiresAt(null);
                releasedSeatIds.add(seat.getId());
            }
        }
        showtimeSeatRepository.saveAll(seats);
        deleteHoldKeysAfterCommit(request.showtimeId(), request.seatIds());
        if (!releasedSeatIds.isEmpty()) {
            publishSeatChanges(
                request.showtimeId(),
                releasedSeatIds.stream()
                    .map(seatId -> new SeatStatusChangeEvent(seatId, "available", null, null))
                    .toList(),
                "RELEASED"
            );
        }

        log.info("Released hold for {} seats in showtime {}", seats.size(), request.showtimeId());
    }

    @Override
    @Transactional
    public void releaseBookedSeats(SeatReleaseRequest request) {
        validateReleaseRequest(request);
        List<ShowtimeSeat> seats = loadAndValidateSeats(request.showtimeId(), request.seatIds(), null, null, null);

        List<Long> releasedSeatIds = new ArrayList<>();
        for (ShowtimeSeat seat : seats) {
            if (seat.getStatus() == ShowtimeSeat.SeatStatus.BOOKED) {
                seat.setStatus(ShowtimeSeat.SeatStatus.AVAILABLE);
                seat.setHeldByUserId(null);
                seat.setHoldExpiresAt(null);
                releasedSeatIds.add(seat.getId());
            }
        }
        showtimeSeatRepository.saveAll(seats);
        if (!releasedSeatIds.isEmpty()) {
            publishSeatChanges(
                request.showtimeId(),
                releasedSeatIds.stream()
                    .map(seatId -> new SeatStatusChangeEvent(seatId, "available", null, null))
                    .toList(),
                "RELEASED"
            );
        }

        log.info("Released {} booked seats for showtime {}", seats.size(), request.showtimeId());
    }

    @Override
    @Transactional(readOnly = true)
    public ShowtimeScheduleView getSchedule(Long showtimeId) {
        return findSchedule(showtimeId)
            .orElseThrow(() -> new CustomException("Showtime not found", HttpStatus.NOT_FOUND, "SHOWTIME_NOT_FOUND"));
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<ShowtimeScheduleView> findSchedule(Long showtimeId) {
        if (showtimeId == null) {
            return Optional.empty();
        }
        return showtimeRepository.findById(showtimeId)
            .map(this::toScheduleView);
    }

    @Override
    @Transactional(readOnly = true)
    public List<ShowtimeScheduleView> findSchedules(Collection<Long> showtimeIds) {
        if (showtimeIds == null || showtimeIds.isEmpty()) {
            return List.of();
        }
        List<Long> distinctIds = showtimeIds.stream()
            .filter(Objects::nonNull)
            .distinct()
            .toList();
        if (distinctIds.isEmpty()) {
            return List.of();
        }
        return showtimeRepository.findAllByIdIn(distinctIds).stream()
            .map(this::toScheduleView)
            .toList();
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<ShowtimeSeatView> findSeat(Long seatId) {
        if (seatId == null) {
            return Optional.empty();
        }
        return showtimeSeatRepository.findById(seatId)
            .map(seat -> new ShowtimeSeatView(
                seat.getId(),
                seat.getShowtimeId(),
                seat.getSeatTemplateId(),
                seat.getPrice(),
                seat.getStatus() != null ? seat.getStatus().name() : null
            ));
    }

    private ShowtimeScheduleView toScheduleView(Showtime showtime) {
        return new ShowtimeScheduleView(
            showtime.getId(),
            showtime.getMovieId(),
            showtime.getEventId(),
            showtime.getRoomId(),
            showtime.getStartTime(),
            showtime.getEndTime(),
            showtime.getStatus() != null ? showtime.getStatus().name() : null
        );
    }

    private void assertShowtimeActiveForReservation(Long showtimeId) {
        Showtime showtime = showtimeRepository.findById(showtimeId)
            .orElseThrow(() -> new CustomException("Showtime not found", HttpStatus.NOT_FOUND, "SHOWTIME_NOT_FOUND"));
        if (showtime.getStatus() == Showtime.Status.CANCELLED) {
            throw new CustomException("Showtime has been cancelled", HttpStatus.CONFLICT, "SHOWTIME_CANCELLED");
        }
        if (showtime.getStatus() == Showtime.Status.ENDED
                || (showtime.getEndTime() != null && LocalDateTime.now().isAfter(showtime.getEndTime()))) {
            throw new CustomException("Showtime has already ended", HttpStatus.CONFLICT, "SHOWTIME_ENDED");
        }
    }

    private void validateRequest(SeatBookingRequest request) {
        if (request == null || request.showtimeId() == null || request.seatIds() == null || request.seatIds().isEmpty()) {
            throw new CustomException("Invalid seat request", HttpStatus.BAD_REQUEST, "INVALID_SEAT_REQUEST");
        }
        validateUniqueSeatIds(request.seatIds());
    }

    private void validateReleaseRequest(SeatReleaseRequest request) {
        if (request == null || request.showtimeId() == null || request.seatIds() == null || request.seatIds().isEmpty()) {
            throw new CustomException("Invalid seat request", HttpStatus.BAD_REQUEST, "INVALID_SEAT_REQUEST");
        }
        validateUniqueSeatIds(request.seatIds());
    }

    private void validateUniqueSeatIds(List<Long> seatIds) {
        Set<Long> uniqueSeatIds = new HashSet<>(seatIds);
        if (uniqueSeatIds.size() != seatIds.size()) {
            throw new CustomException("Duplicate seat ids", HttpStatus.BAD_REQUEST, "DUPLICATE_SEAT_IDS");
        }
    }

    private List<ShowtimeSeat> loadAndValidateSeats(
        Long showtimeId,
        List<Long> seatIds,
        ShowtimeSeat.SeatStatus requiredStatus,
        String statusMessage,
        String statusErrorCode
    ) {
        List<ShowtimeSeat> foundSeats = showtimeSeatRepository.findAllById(seatIds);
        Map<Long, ShowtimeSeat> seatById = foundSeats.stream()
            .collect(Collectors.toMap(ShowtimeSeat::getId, Function.identity()));

        List<ShowtimeSeat> orderedSeats = new ArrayList<>(seatIds.size());
        for (Long seatId : seatIds) {
            ShowtimeSeat seat = seatById.get(seatId);
            if (seat == null) {
                throw new CustomException("Seat not found", HttpStatus.NOT_FOUND, "SEAT_NOT_FOUND");
            }
            if (!showtimeId.equals(seat.getShowtimeId())) {
                throw new CustomException("Seat does not belong to showtime", HttpStatus.CONFLICT, "SEAT_SHOWTIME_MISMATCH");
            }
            if (requiredStatus != null && seat.getStatus() != requiredStatus) {
                throw new CustomException(statusMessage, HttpStatus.CONFLICT, statusErrorCode);
            }
            orderedSeats.add(seat);
        }

        return orderedSeats;
    }

    private void validateHoldOwners(
        SeatBookingRequest request,
        List<ShowtimeSeat> seats,
        String message,
        String errorCode
    ) {
        if (request.userId() == null) {
            throw new CustomException("Seat hold owner is required", HttpStatus.BAD_REQUEST, "SEAT_HOLD_OWNER_REQUIRED");
        }

        Map<Long, ShowtimeSeat> seatById = seats.stream()
            .collect(Collectors.toMap(ShowtimeSeat::getId, Function.identity()));
        Instant now = Instant.now();
        for (Long seatId : request.seatIds()) {
            ShowtimeSeat seat = seatById.get(seatId);
            if (SeatHoldPolicy.ownedActiveHold(seat, request.userId(), now) || redisOwnerMatches(request, seatId)) {
                continue;
            }
            throw new CustomException(message, HttpStatus.CONFLICT, errorCode);
        }
    }

    private boolean redisOwnerMatches(SeatBookingRequest request, Long seatId) {
        try {
            Object holder = redisTemplate.opsForValue().get(SeatHoldPolicy.holdKey(request.showtimeId(), seatId));
            return holder != null && String.valueOf(request.userId()).equals(String.valueOf(holder));
        } catch (DataAccessException exception) {
            log.warn("Redis unavailable while checking the hold owner for seat {}. Using the database hold.", seatId);
            return false;
        }
    }

    /**
     * Atomically claims the Redis hold of seats whose hold has expired so that no other customer can grab them
     * while the confirmation is in flight. If any seat cannot be claimed, all claims made so far are rolled back.
     */
    private void softLockExpiredHolds(SeatBookingRequest request, List<ShowtimeSeat> expiredHoldSeats, String requesterId) {
        List<Long> claimedSeatIds = new ArrayList<>();
        for (ShowtimeSeat seat : expiredHoldSeats) {
            String key = SeatHoldPolicy.holdKey(request.showtimeId(), seat.getId());
            Boolean claimed;
            try {
                claimed = redisTemplate.opsForValue().setIfAbsent(key, requesterId, SeatHoldPolicy.HOLD_TTL);
            } catch (DataAccessException exception) {
                log.warn("Redis unavailable while soft-locking seat {}. Confirming from the database row lock.", seat.getId());
                return;
            }
            if (!Boolean.TRUE.equals(claimed)) {
                deleteHoldKeys(request.showtimeId(), claimedSeatIds);
                throw seatAlreadyTaken(seat.getId());
            }
            claimedSeatIds.add(seat.getId());
            log.warn("Fallback confirmed seat {} for showtime {} after hold expiration", seat.getId(), request.showtimeId());
        }
    }

    private CustomException seatAlreadyTaken(Long seatId) {
        return new CustomException("Seat " + seatId + " is no longer available", HttpStatus.CONFLICT, "SEAT_ALREADY_TAKEN");
    }

    private void deleteHoldKeys(Long showtimeId, List<Long> seatIds) {
        for (Long seatId : seatIds) {
            try {
                redisTemplate.delete(SeatHoldPolicy.holdKey(showtimeId, seatId));
            } catch (DataAccessException exception) {
                log.warn("Redis unavailable while deleting the hold for showtime {} seat {}", showtimeId, seatId);
            }
        }
    }

    private void deleteHoldKeysAfterCommit(Long showtimeId, List<Long> seatIds) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            deleteHoldKeys(showtimeId, seatIds);
            return;
        }

        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                deleteHoldKeys(showtimeId, seatIds);
            }
        });
    }

    private void publishSeatChanges(Long showtimeId, List<SeatStatusChangeEvent> changes, String eventType) {
        if (seatRealtimePublisher == null || changes == null || changes.isEmpty()) {
            return;
        }
        seatRealtimePublisher.publishSeatsUpdated(
            new ShowtimeSeatsUpdatedEvent(showtimeId, changes, eventType, Instant.now())
        );
    }

    private SeatHoldValidationResult toValidationResult(List<ShowtimeSeat> seats) {
        List<SeatView> seatViews = toSeatViews(seats);
        BigDecimal totalAmount = seatViews.stream()
            .map(SeatView::price)
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        return new SeatHoldValidationResult(seatViews, totalAmount);
    }

    private List<SeatView> toSeatViews(List<ShowtimeSeat> seats) {
        return seats.stream()
            .map(seat -> new SeatView(seat.getId(), seat.getPrice() != null ? seat.getPrice() : BigDecimal.ZERO))
            .toList();
    }
}
