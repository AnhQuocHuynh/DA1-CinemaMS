package com.uit.cinema.booking.config;

import lombok.Getter;
import lombok.Setter;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

@Getter
@Setter
@Component
@ConfigurationProperties(prefix = "booking.ticket")
public class TicketExpirationProperties {

    private boolean expirationEnabled = true;
    private long expirationIntervalMs = 300000L;
    private long expirationGraceMinutes = 0L;
    private String checkinCutoffMode = "END_TIME";
    private long checkinGraceMinutes = 0L;
}
