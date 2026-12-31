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
import com.uit.cinema.showtime.service.contract.ShowtimeScheduleView;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.http.HttpStatus;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class SeatReservationServiceImplTest {

    @Mock
    private ShowtimeSeatRepository showtimeSeatRepository;
    @Mock
    private ShowtimeRepository showtimeRepository;
    @Mock
    private RedisTemplate<String, Object> redisTemplate;
    @Mock
    private ValueOperations<String, Object> valueOperations;
    @Mock
    private SeatRealtimePublisher seatRealtimePublisher;

    @InjectMocks
    private SeatReservationServiceImpl seatReservationService;

    @BeforeEach
    void setUpActiveShowtime() {
        lenient().when(showtimeRepository.findById(1L)).thenReturn(Optional.of(activeShowtime(1L)));
    }

    @Test
    void validateHeldSeats_Success() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L, 11L));
        ShowtimeSeat seat1 = heldSeat(10L);
        ShowtimeSeat seat2 = heldSeat(11L);

        when(showtimeSeatRepository.findAllById(List.of(10L, 11L))).thenReturn(List.of(seat1, seat2));
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.get(SeatHoldPolicy.holdKey(1L, 10L))).thenReturn("1");
        when(valueOperations.get(SeatHoldPolicy.holdKey(1L, 11L))).thenReturn("1");

        SeatHoldValidationResult result = seatReservationService.validateHeldSeats(request);

        assertEquals(2, result.seats().size());
        assertEquals(new BigDecimal("20"), result.totalAmount());
    }

    @Test
    void validateHeldSeats_SeatNotHeld_ThrowsException() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        ShowtimeSeat seat = ShowtimeSeat.builder()
            .id(10L)
            .showtimeId(1L)
            .status(ShowtimeSeat.SeatStatus.AVAILABLE)
            .price(BigDecimal.TEN)
            .build();

        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(seat));

        CustomException ex = assertThrows(CustomException.class, () -> seatReservationService.validateHeldSeats(request));
        assertEquals("SEAT_NOT_HELD", ex.getErrorCode());
        assertEquals(HttpStatus.CONFLICT, ex.getStatus());
    }

    @Test
    void validateHeldSeats_HoldOwnerMismatch_ThrowsException() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(heldSeat(10L)));
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.get(SeatHoldPolicy.holdKey(1L, 10L))).thenReturn("2");

        CustomException ex = assertThrows(CustomException.class, () -> seatReservationService.validateHeldSeats(request));
        assertEquals("SEAT_HOLD_INVALID", ex.getErrorCode());
        assertEquals(HttpStatus.CONFLICT, ex.getStatus());
    }

    @Test
    void confirmHeldSeats_Success() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        ShowtimeSeat seat = heldSeat(10L);
        seat.setHeldByUserId(1L);

        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(seat));
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.get(SeatHoldPolicy.holdKey(1L, 10L))).thenReturn("1");

        SeatBookingResult result = seatReservationService.confirmHeldSeats(request);

        assertEquals(1, result.affectedRows());
        assertEquals(ShowtimeSeat.SeatStatus.BOOKED, seat.getStatus());
        assertNull(seat.getHeldByUserId());
        assertNull(seat.getHoldExpiresAt());
        assertEquals(1, result.seats().size());
        verify(showtimeSeatRepository).saveAll(anyList());
        verify(redisTemplate).delete(SeatHoldPolicy.holdKey(1L, 10L));
    }

    @Test
    void bookAvailableSeats_Success() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        ShowtimeSeat seat = ShowtimeSeat.builder()
            .id(10L)
            .showtimeId(1L)
            .status(ShowtimeSeat.SeatStatus.AVAILABLE)
            .price(BigDecimal.TEN)
            .build();

        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(seat));

        SeatBookingResult result = seatReservationService.bookAvailableSeats(request);

        assertEquals(1, result.affectedRows());
        assertEquals(ShowtimeSeat.SeatStatus.BOOKED, seat.getStatus());
        verify(showtimeSeatRepository).saveAll(anyList());
    }

    @Test
    void releaseHeldSeats_Success() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        ShowtimeSeat seat = heldSeat(10L);

        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(seat));

        seatReservationService.releaseHeldSeats(request);

        assertEquals(ShowtimeSeat.SeatStatus.AVAILABLE, seat.getStatus());
        verify(showtimeSeatRepository).saveAll(anyList());
        verify(redisTemplate).delete(SeatHoldPolicy.holdKey(1L, 10L));
    }

    @Test
    void releaseBookedSeats_Success() {
        SeatReleaseRequest request = new SeatReleaseRequest(1L, List.of(10L));
        ShowtimeSeat seat = ShowtimeSeat.builder()
            .id(10L)
            .showtimeId(1L)
            .status(ShowtimeSeat.SeatStatus.BOOKED)
            .price(BigDecimal.TEN)
            .build();

        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(seat));

        seatReservationService.releaseBookedSeats(request);

        assertEquals(ShowtimeSeat.SeatStatus.AVAILABLE, seat.getStatus());
        verify(showtimeSeatRepository).saveAll(anyList());
    }

    @Test
    void validateHeldSeats_WhenRedisIsDown_AcceptsActiveDatabaseHold() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        ShowtimeSeat seat = heldSeat(10L);
        seat.setHeldByUserId(1L);
        seat.setHoldExpiresAt(Instant.now().plusSeconds(60));
        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(seat));

        SeatHoldValidationResult result = seatReservationService.validateHeldSeats(request);

        assertEquals(1, result.seats().size());
    }

    @Test
    void validateHeldSeats_WhenDatabaseHoldExpiredAndRedisIsDown_ThrowsException() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        ShowtimeSeat seat = heldSeat(10L);
        seat.setHeldByUserId(1L);
        seat.setHoldExpiresAt(Instant.now().minusSeconds(5));
        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(seat));
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.get(SeatHoldPolicy.holdKey(1L, 10L)))
            .thenThrow(new RedisConnectionFailureException("redis down"));

        CustomException exception = assertThrows(
            CustomException.class,
            () -> seatReservationService.validateHeldSeats(request)
        );

        assertEquals("SEAT_HOLD_INVALID", exception.getErrorCode());
    }

    @Test
    void getSchedule_ReturnsProjection() {
        Showtime showtime = Showtime.builder()
            .id(1L)
            .movieId(2L)
            .roomId(3L)
            .startTime(LocalDateTime.now().plusHours(1))
            .endTime(LocalDateTime.now().plusHours(3))
            .status(Showtime.Status.SCHEDULED)
            .build();
        when(showtimeRepository.findById(1L)).thenReturn(Optional.of(showtime));

        ShowtimeScheduleView result = seatReservationService.getSchedule(1L);

        assertEquals(1L, result.showtimeId());
        assertEquals(2L, result.movieId());
        assertEquals("SCHEDULED", result.status());
    }

    @Test
    void confirmHeldSeats_whenHoldExpiredAndSeatStillHeld_fallbackConfirmsSeat() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        ShowtimeSeat seat = heldSeat(10L);

        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(seat));
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.get(SeatHoldPolicy.holdKey(1L, 10L))).thenReturn(null);
        when(valueOperations.setIfAbsent(SeatHoldPolicy.holdKey(1L, 10L), "1", SeatHoldPolicy.HOLD_TTL)).thenReturn(true);

        SeatBookingResult result = seatReservationService.confirmHeldSeats(request);

        assertEquals(1, result.affectedRows());
        assertEquals(ShowtimeSeat.SeatStatus.BOOKED, seat.getStatus());
        verify(showtimeSeatRepository).saveAll(anyList());
        verify(redisTemplate).delete(SeatHoldPolicy.holdKey(1L, 10L));
    }

    @Test
    void confirmHeldSeats_whenHoldExpiredAndSeatAvailable_fallbackConfirmsSeat() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        ShowtimeSeat seat = availableSeat(10L);

        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(seat));
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.get(SeatHoldPolicy.holdKey(1L, 10L))).thenReturn(null);
        when(valueOperations.setIfAbsent(SeatHoldPolicy.holdKey(1L, 10L), "1", SeatHoldPolicy.HOLD_TTL)).thenReturn(true);

        SeatBookingResult result = seatReservationService.confirmHeldSeats(request);

        assertEquals(1, result.affectedRows());
        assertEquals(ShowtimeSeat.SeatStatus.BOOKED, seat.getStatus());
        verify(showtimeSeatRepository).saveAll(anyList());
    }

    @Test
    void confirmHeldSeats_whenSeatHeldByAnotherUser_throwsSeatAlreadyTaken() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        ShowtimeSeat seat = heldSeat(10L);

        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(seat));
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.get(SeatHoldPolicy.holdKey(1L, 10L))).thenReturn("2");

        CustomException ex = assertThrows(CustomException.class, () -> seatReservationService.confirmHeldSeats(request));

        assertEquals("SEAT_ALREADY_TAKEN", ex.getErrorCode());
        assertEquals(HttpStatus.CONFLICT, ex.getStatus());
        assertEquals(ShowtimeSeat.SeatStatus.HELD, seat.getStatus());
        verify(showtimeSeatRepository, never()).saveAll(anyList());
    }

    @Test
    void confirmHeldSeats_whenSeatAlreadyBooked_throwsSeatAlreadyTaken() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        ShowtimeSeat seat = ShowtimeSeat.builder()
            .id(10L)
            .showtimeId(1L)
            .status(ShowtimeSeat.SeatStatus.BOOKED)
            .price(BigDecimal.TEN)
            .build();

        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(seat));

        CustomException ex = assertThrows(CustomException.class, () -> seatReservationService.confirmHeldSeats(request));

        assertEquals("SEAT_ALREADY_TAKEN", ex.getErrorCode());
        assertEquals(HttpStatus.CONFLICT, ex.getStatus());
        verify(showtimeSeatRepository, never()).saveAll(anyList());
    }

    @Test
    void confirmHeldSeats_whenFallbackClaimLostToAnotherUser_rollsBackClaimsAndThrows() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L, 11L));
        ShowtimeSeat seat1 = heldSeat(10L);
        ShowtimeSeat seat2 = heldSeat(11L);

        when(showtimeSeatRepository.findAllById(List.of(10L, 11L))).thenReturn(List.of(seat1, seat2));
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.get(SeatHoldPolicy.holdKey(1L, 10L))).thenReturn(null);
        when(valueOperations.get(SeatHoldPolicy.holdKey(1L, 11L))).thenReturn(null);
        when(valueOperations.setIfAbsent(SeatHoldPolicy.holdKey(1L, 10L), "1", SeatHoldPolicy.HOLD_TTL)).thenReturn(true);
        when(valueOperations.setIfAbsent(SeatHoldPolicy.holdKey(1L, 11L), "1", SeatHoldPolicy.HOLD_TTL)).thenReturn(false);

        CustomException ex = assertThrows(CustomException.class, () -> seatReservationService.confirmHeldSeats(request));

        assertEquals("SEAT_ALREADY_TAKEN", ex.getErrorCode());
        verify(redisTemplate).delete(SeatHoldPolicy.holdKey(1L, 10L));
        verify(showtimeSeatRepository, never()).saveAll(anyList());
        assertEquals(ShowtimeSeat.SeatStatus.HELD, seat1.getStatus());
        assertEquals(ShowtimeSeat.SeatStatus.HELD, seat2.getStatus());
    }

    @Test
    void confirmHeldSeats_whenOwnerMissing_throwsBadRequest() {
        SeatBookingRequest request = new SeatBookingRequest(null, 1L, List.of(10L));

        CustomException ex = assertThrows(CustomException.class, () -> seatReservationService.confirmHeldSeats(request));

        assertEquals("SEAT_HOLD_OWNER_REQUIRED", ex.getErrorCode());
        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatus());
    }

    @Test
    void confirmHeldSeats_whenSeatNotFound_throwsNotFound() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of());

        CustomException ex = assertThrows(CustomException.class, () -> seatReservationService.confirmHeldSeats(request));

        assertEquals("SEAT_NOT_FOUND", ex.getErrorCode());
    }

    @Test
    void confirmHeldSeats_whenRedisDownAndDatabaseHoldActive_confirmsSeat() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        ShowtimeSeat seat = heldSeat(10L);
        seat.setHeldByUserId(1L);
        seat.setHoldExpiresAt(Instant.now().plusSeconds(300));

        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(seat));
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.get(SeatHoldPolicy.holdKey(1L, 10L)))
            .thenThrow(new RedisConnectionFailureException("redis down"));

        SeatBookingResult result = seatReservationService.confirmHeldSeats(request);

        assertEquals(1, result.affectedRows());
        assertEquals(ShowtimeSeat.SeatStatus.BOOKED, seat.getStatus());
        assertNull(seat.getHeldByUserId());
        assertNull(seat.getHoldExpiresAt());
        verify(valueOperations, never()).setIfAbsent(anyString(), any(), any(Duration.class));
        verify(showtimeSeatRepository).saveAll(anyList());
    }

    @Test
    void confirmHeldSeats_whenRedisDownAndDatabaseHoldExpired_fallbackConfirmsSeat() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        ShowtimeSeat seat = heldSeat(10L);
        seat.setHeldByUserId(1L);
        seat.setHoldExpiresAt(Instant.now().minusSeconds(5));

        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(seat));
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.get(SeatHoldPolicy.holdKey(1L, 10L)))
            .thenThrow(new RedisConnectionFailureException("redis down"));

        SeatBookingResult result = seatReservationService.confirmHeldSeats(request);

        assertEquals(1, result.affectedRows());
        assertEquals(ShowtimeSeat.SeatStatus.BOOKED, seat.getStatus());
        verify(showtimeSeatRepository).saveAll(anyList());
    }

    @Test
    void confirmHeldSeats_whenRedisDownAndDatabaseHoldedByAnotherUser_throwsSeatAlreadyTaken() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        ShowtimeSeat seat = heldSeat(10L);
        seat.setHeldByUserId(2L);
        seat.setHoldExpiresAt(Instant.now().plusSeconds(300));

        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(seat));
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.get(SeatHoldPolicy.holdKey(1L, 10L)))
            .thenThrow(new RedisConnectionFailureException("redis down"));

        CustomException ex = assertThrows(CustomException.class, () -> seatReservationService.confirmHeldSeats(request));

        assertEquals("SEAT_ALREADY_TAKEN", ex.getErrorCode());
        verify(showtimeSeatRepository, never()).saveAll(anyList());
    }

    @Test
    void confirmHeldSeats_whenRedisFailsDuringSoftLock_stillConfirmsSeat() {
        SeatBookingRequest request = new SeatBookingRequest(1L, 1L, List.of(10L));
        ShowtimeSeat seat = heldSeat(10L);

        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(seat));
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.get(SeatHoldPolicy.holdKey(1L, 10L))).thenReturn(null);
        when(valueOperations.setIfAbsent(SeatHoldPolicy.holdKey(1L, 10L), "1", SeatHoldPolicy.HOLD_TTL))
            .thenThrow(new RedisConnectionFailureException("redis down"));

        SeatBookingResult result = seatReservationService.confirmHeldSeats(request);

        assertEquals(1, result.affectedRows());
        assertEquals(ShowtimeSeat.SeatStatus.BOOKED, seat.getStatus());
    }

    @Test
    void validateHeldSeats_whenShowtimeEnded_throwsShowtimeEnded() {
        Showtime ended = activeShowtime(1L);
        ended.setStatus(Showtime.Status.ENDED);
        when(showtimeRepository.findById(1L)).thenReturn(Optional.of(ended));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> seatReservationService.validateHeldSeats(new SeatBookingRequest(1L, 1L, List.of(10L)))
        );

        assertEquals("SHOWTIME_ENDED", ex.getErrorCode());
        assertEquals(HttpStatus.CONFLICT, ex.getStatus());
        verify(showtimeSeatRepository, never()).findAllById(any());
    }

    @Test
    void bookAvailableSeats_whenShowtimePastEndTime_throwsShowtimeEnded() {
        Showtime past = activeShowtime(1L);
        past.setStartTime(LocalDateTime.now().minusHours(4));
        past.setEndTime(LocalDateTime.now().minusMinutes(5));
        when(showtimeRepository.findById(1L)).thenReturn(Optional.of(past));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> seatReservationService.bookAvailableSeats(new SeatBookingRequest(1L, 1L, List.of(10L)))
        );

        assertEquals("SHOWTIME_ENDED", ex.getErrorCode());
        assertEquals(HttpStatus.CONFLICT, ex.getStatus());
        verify(showtimeSeatRepository, never()).saveAll(anyList());
    }

    @Test
    void confirmHeldSeats_whenShowtimeCancelled_throwsShowtimeCancelled() {
        Showtime cancelled = activeShowtime(1L);
        cancelled.setStatus(Showtime.Status.CANCELLED);
        when(showtimeRepository.findById(1L)).thenReturn(Optional.of(cancelled));

        CustomException ex = assertThrows(
            CustomException.class,
            () -> seatReservationService.confirmHeldSeats(new SeatBookingRequest(1L, 1L, List.of(10L)))
        );

        assertEquals("SHOWTIME_CANCELLED", ex.getErrorCode());
        assertEquals(HttpStatus.CONFLICT, ex.getStatus());
        verify(showtimeSeatRepository, never()).saveAll(anyList());
    }

    @Test
    void findSchedules_deduplicatesIdsAndMapsViews() {
        Showtime s1 = activeShowtime(1L);
        Showtime s2 = activeShowtime(2L);
        s2.setStatus(Showtime.Status.ENDED);
        when(showtimeRepository.findAllByIdIn(List.of(1L, 2L))).thenReturn(List.of(s1, s2));

        List<ShowtimeScheduleView> views = seatReservationService.findSchedules(java.util.Arrays.asList(1L, 1L, null, 2L));

        assertEquals(2, views.size());
        assertEquals("SCHEDULED", views.get(0).status());
        assertEquals("ENDED", views.get(1).status());
    }

    @Test
    void bookAvailableSeats_publishesRealtimeBookedEvent() {
        ShowtimeSeat s1 = availableSeat(10L);
        when(showtimeSeatRepository.findAllById(List.of(10L))).thenReturn(List.of(s1));

        seatReservationService.bookAvailableSeats(new SeatBookingRequest(1L, 1L, List.of(10L)));

        verify(seatRealtimePublisher).publishSeatsUpdated(org.mockito.ArgumentMatchers.argThat(event ->
            event.showtimeId().equals(1L)
                && "BOOKED".equals(event.eventType())
                && event.seats().size() == 1
                && "sold".equals(event.seats().get(0).status())
        ));
    }

    private Showtime activeShowtime(Long id) {
        return Showtime.builder()
            .id(id)
            .movieId(2L)
            .roomId(3L)
            .startTime(LocalDateTime.now().plusHours(1))
            .endTime(LocalDateTime.now().plusHours(3))
            .basePrice(BigDecimal.valueOf(80000))
            .status(Showtime.Status.SCHEDULED)
            .build();
    }

    private ShowtimeSeat availableSeat(Long seatId) {
        return ShowtimeSeat.builder()
            .id(seatId)
            .showtimeId(1L)
            .status(ShowtimeSeat.SeatStatus.AVAILABLE)
            .price(BigDecimal.TEN)
            .build();
    }

    private ShowtimeSeat heldSeat(Long seatId) {
        return ShowtimeSeat.builder()
            .id(seatId)
            .showtimeId(1L)
            .status(ShowtimeSeat.SeatStatus.HELD)
            .price(BigDecimal.TEN)
            .build();
    }
}
