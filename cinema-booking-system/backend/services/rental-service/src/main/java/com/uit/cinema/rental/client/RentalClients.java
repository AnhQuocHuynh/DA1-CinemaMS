package com.uit.cinema.rental.client;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Map;

public interface RentalClients {

    record FacilityRoom(Long id, Long cinemaId, String name, boolean active, boolean underMaintenance) {
    }

    record MovieFact(Long id, Integer durationMinutes, boolean active) {
    }

    record CinemaScope(String realmRole, List<Long> cinemaIds) {
    }

    record UserSummary(Long id, String fullName, String email, String phone) {
    }

    interface FacilityRoomClient {
        FacilityRoom getRoom(Long roomId);
    }

    interface MovieClient {
        MovieFact getMovie(Long movieId);
    }

    record ShowtimeSlot(LocalDateTime startTime, LocalDateTime endTime, String status) {
    }

    interface ShowtimeSlotClient {
        boolean hasShowtimeOverlap(Long roomId, LocalDateTime start, LocalDateTime end);

        List<ShowtimeSlot> activeShowtimes(Long roomId, LocalDateTime from, LocalDateTime to);
    }

    interface CinemaScopeClient {
        CinemaScope scopeOf(Long userId);
    }

    interface UserSummaryClient {
        Map<Long, UserSummary> getUsersByIds(Collection<Long> userIds);
    }
}
