package com.uit.cinema.booking.config;

import lombok.Getter;
import lombok.Setter;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

@Getter
@Setter
@Component
@ConfigurationProperties(prefix = "booking.order")
public class PendingOrderCleanupProperties {

    private boolean pendingCleanupEnabled = true;
    private long pendingCleanupIntervalMs = 300000L;
    private long pendingCleanupMinutes = 45L;
}
