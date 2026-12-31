package com.uit.cinema.showtime.client;

import com.uit.cinema.showtime.service.SeatRealtimePublisher;
import com.uit.cinema.showtime.service.contract.ShowtimeSeatsUpdatedEvent;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.client.RestClient;

import java.time.Duration;
import java.util.concurrent.CompletableFuture;

@Slf4j
@Component
public class HttpSeatRealtimePublisher implements SeatRealtimePublisher {

    private final RestClient restClient;
    private final boolean asyncEnabled;

    public HttpSeatRealtimePublisher(
        RestClient.Builder builder,
        @Value("${services.notification.url:http://localhost:5004}") String notificationBaseUrl,
        @Value("${app.internal-token:local-dev-internal-token}") String internalToken,
        @Value("${showtime.realtime.async-enabled:true}") boolean asyncEnabled
    ) {
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(Duration.ofMillis(1500));
        requestFactory.setReadTimeout(Duration.ofMillis(2000));

        this.restClient = builder
            .baseUrl(notificationBaseUrl)
            .requestFactory(requestFactory)
            .defaultHeader("X-Internal-Token", internalToken)
            .build();
        this.asyncEnabled = asyncEnabled;
    }

    @Override
    public void publishSeatsUpdated(ShowtimeSeatsUpdatedEvent event) {
        if (event == null || event.showtimeId() == null || event.seats() == null || event.seats().isEmpty()) {
            return;
        }

        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    dispatch(event);
                }
            });
            return;
        }

        dispatch(event);
    }

    private void dispatch(ShowtimeSeatsUpdatedEvent event) {
        if (asyncEnabled) {
            CompletableFuture.runAsync(() -> sendHttp(event));
            return;
        }
        sendHttp(event);
    }

    private void sendHttp(ShowtimeSeatsUpdatedEvent event) {
        try {
            restClient.post()
                .uri("/internal/realtime/seats-updated")
                .contentType(MediaType.APPLICATION_JSON)
                .body(event)
                .retrieve()
                .toBodilessEntity();
        } catch (Exception ex) {
            log.warn("Realtime seat broadcast skipped for showtime {}: {}", event.showtimeId(), ex.getMessage());
        }
    }
}
