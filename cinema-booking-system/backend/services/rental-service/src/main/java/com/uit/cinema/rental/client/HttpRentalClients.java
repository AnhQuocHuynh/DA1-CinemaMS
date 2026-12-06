package com.uit.cinema.rental.client;

import com.uit.cinema.core.dto.response.ApiResponse;
import com.uit.cinema.core.exception.CustomException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

@Component
public class HttpRentalClients implements
    RentalClients.FacilityRoomClient,
    RentalClients.MovieClient,
    RentalClients.ShowtimeSlotClient,
    RentalClients.CinemaScopeClient,
    RentalClients.UserSummaryClient {

    private final RestClient facility;
    private final RestClient catalog;
    private final RestClient showtime;
    private final RestClient identity;

    public HttpRentalClients(
        RestClient.Builder builder,
        @Value("${services.facility.url}") String facilityUrl,
        @Value("${services.catalog.url}") String catalogUrl,
        @Value("${services.showtime.url}") String showtimeUrl,
        @Value("${services.identity.url}") String identityUrl,
        @Value("${app.internal-token}") String internalToken
    ) {
        this.facility = builder.clone().baseUrl(facilityUrl).defaultHeader("X-Internal-Token", internalToken).build();
        this.catalog = builder.clone().baseUrl(catalogUrl).build();
        this.showtime = builder.clone().baseUrl(showtimeUrl).defaultHeader("X-Internal-Token", internalToken).build();
        this.identity = builder.clone().baseUrl(identityUrl).defaultHeader("X-Internal-Token", internalToken).build();
    }

    @Override
    public RentalClients.FacilityRoom getRoom(Long roomId) {
        try {
            ApiResponse<FacilityRoomPayload> response = facility.get()
                .uri("/internal/facility/rooms/{roomId}", roomId)
                .retrieve()
                .body(new ParameterizedTypeReference<>() {});
            if (response == null || response.getData() == null) {
                throw new CustomException("Room not found", HttpStatus.NOT_FOUND, "ROOM_NOT_FOUND");
            }
            FacilityRoomPayload room = response.getData();
            return new RentalClients.FacilityRoom(room.id, room.cinemaId, room.name, room.active, room.underMaintenance);
        } catch (CustomException ex) {
            throw ex;
        } catch (RestClientResponseException ex) {
            if (ex.getStatusCode().value() == 404) {
                throw new CustomException("Room not found", HttpStatus.NOT_FOUND, "ROOM_NOT_FOUND");
            }
            throw new CustomException("Facility is unavailable", HttpStatus.SERVICE_UNAVAILABLE, "FACILITY_UNAVAILABLE");
        } catch (RestClientException ex) {
            throw new CustomException("Facility is unavailable", HttpStatus.SERVICE_UNAVAILABLE, "FACILITY_UNAVAILABLE");
        }
    }

    @Override
    public RentalClients.MovieFact getMovie(Long movieId) {
        try {
            ApiResponse<MoviePayload> response = catalog.get()
                .uri("/api/movies/{id}", movieId)
                .retrieve()
                .body(new ParameterizedTypeReference<>() {});
            if (response == null || response.getData() == null) {
                throw new CustomException("Movie not found", HttpStatus.NOT_FOUND, "MOVIE_NOT_FOUND");
            }
            MoviePayload movie = response.getData();
            return new RentalClients.MovieFact(movie.id, movie.durationMinutes, movie.active);
        } catch (CustomException ex) {
            throw ex;
        } catch (RestClientException ex) {
            throw new CustomException("Catalog is unavailable", HttpStatus.SERVICE_UNAVAILABLE, "CATALOG_UNAVAILABLE");
        }
    }

    @Override
    public boolean hasShowtimeOverlap(Long roomId, LocalDateTime start, LocalDateTime end) {
        try {
            ApiResponse<Boolean> response = showtime.get()
                .uri(uri -> uri.path("/internal/showtimes/rooms/{roomId}/overlaps")
                    .queryParam("start", start.toString())
                    .queryParam("end", end.toString())
                    .build(roomId))
                .retrieve()
                .body(new ParameterizedTypeReference<>() {});
            if (response == null || response.getData() == null) {
                throw new CustomException("Showtime is unavailable", HttpStatus.SERVICE_UNAVAILABLE, "SHOWTIME_UNAVAILABLE");
            }
            return response.getData();
        } catch (CustomException ex) {
            throw ex;
        } catch (RestClientException ex) {
            throw new CustomException("Showtime is unavailable", HttpStatus.SERVICE_UNAVAILABLE, "SHOWTIME_UNAVAILABLE");
        }
    }

    @Override
    public List<RentalClients.ShowtimeSlot> activeShowtimes(Long roomId, LocalDateTime from, LocalDateTime to) {
        try {
            ApiResponse<List<ShowtimePayload>> response = showtime.get()
                .uri(uri -> uri.path("/internal/showtimes/rooms/{roomId}/schedule")
                    .queryParam("from", from.toString())
                    .queryParam("to", to.toString())
                    .build(roomId))
                .retrieve()
                .body(new ParameterizedTypeReference<>() {});
            if (response == null || response.getData() == null) {
                return List.of();
            }
            return response.getData().stream()
                .filter(slot -> slot != null && slot.startTime != null && slot.endTime != null)
                .map(slot -> new RentalClients.ShowtimeSlot(slot.startTime, slot.endTime, slot.status))
                .toList();
        } catch (CustomException ex) {
            throw ex;
        } catch (RestClientException ex) {
            throw new CustomException("Showtime is unavailable", HttpStatus.SERVICE_UNAVAILABLE, "SHOWTIME_UNAVAILABLE");
        }
    }

    @Override
    public RentalClients.CinemaScope scopeOf(Long userId) {
        try {
            ApiResponse<ScopePayload> response = identity.get()
                .uri("/internal/users/{id}/cinema-scope", userId)
                .retrieve()
                .body(new ParameterizedTypeReference<>() {});
            if (response == null || response.getData() == null || response.getData().realmRole == null) {
                throw new CustomException("Identity is unavailable", HttpStatus.SERVICE_UNAVAILABLE, "IDENTITY_UNAVAILABLE");
            }
            ScopePayload scope = response.getData();
            List<Long> cinemas = scope.cinemaIds == null ? List.of() : scope.cinemaIds;
            return new RentalClients.CinemaScope(scope.realmRole, cinemas);
        } catch (CustomException ex) {
            throw ex;
        } catch (RestClientException ex) {
            throw new CustomException("Identity is unavailable", HttpStatus.SERVICE_UNAVAILABLE, "IDENTITY_UNAVAILABLE");
        }
    }

    @Override
    public Map<Long, RentalClients.UserSummary> getUsersByIds(Collection<Long> userIds) {
        if (userIds == null || userIds.isEmpty()) {
            return Map.of();
        }
        List<Long> distinctIds = userIds.stream()
            .filter(Objects::nonNull)
            .filter(id -> id > 0)
            .distinct()
            .toList();
        if (distinctIds.isEmpty()) {
            return Map.of();
        }
        try {
            ApiResponse<List<UserSummaryPayload>> response = identity.post()
                .uri("/internal/users/batch")
                .body(Map.of("ids", distinctIds))
                .retrieve()
                .body(new ParameterizedTypeReference<>() {});
            if (response == null || response.getData() == null) {
                return Map.of();
            }
            Map<Long, RentalClients.UserSummary> result = new LinkedHashMap<>();
            for (UserSummaryPayload item : response.getData()) {
                if (item != null && item.id != null) {
                    result.put(item.id, new RentalClients.UserSummary(item.id, item.fullName, item.email, item.phone));
                }
            }
            return result;
        } catch (RestClientException ex) {
            return Map.of();
        }
    }

    @com.fasterxml.jackson.annotation.JsonIgnoreProperties(ignoreUnknown = true)
    private static final class FacilityRoomPayload {
        public Long id;
        public Long cinemaId;
        public String name;
        public boolean active;
        public boolean underMaintenance;
    }

    @com.fasterxml.jackson.annotation.JsonIgnoreProperties(ignoreUnknown = true)
    private static final class MoviePayload {
        public Long id;
        public Integer durationMinutes;
        public boolean active;
    }

    @com.fasterxml.jackson.annotation.JsonIgnoreProperties(ignoreUnknown = true)
    private static final class ScopePayload {
        public String realmRole;
        public List<Long> cinemaIds;
    }

    @com.fasterxml.jackson.annotation.JsonIgnoreProperties(ignoreUnknown = true)
    public static final class UserSummaryPayload {
        public Long id;
        public String fullName;
        public String email;
        public String phone;
    }

    @com.fasterxml.jackson.annotation.JsonIgnoreProperties(ignoreUnknown = true)
    public static final class ShowtimePayload {
        public LocalDateTime startTime;
        public LocalDateTime endTime;
        public String status;

        public ShowtimePayload() {
        }

        public LocalDateTime getStartTime() {
            return startTime;
        }

        public void setStartTime(LocalDateTime startTime) {
            this.startTime = startTime;
        }

        public LocalDateTime getEndTime() {
            return endTime;
        }

        public void setEndTime(LocalDateTime endTime) {
            this.endTime = endTime;
        }

        public String getStatus() {
            return status;
        }

        public void setStatus(String status) {
            this.status = status;
        }
    }
}
