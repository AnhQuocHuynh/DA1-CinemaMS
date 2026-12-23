package com.uit.cinema.booking.client;

import com.uit.cinema.core.exception.CustomException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

import java.math.BigDecimal;
import java.util.Map;
import java.util.Optional;

@Slf4j
@Component
public class HttpPaymentService {

    private final RestClient restClient;
    private final String refundPath;

    public HttpPaymentService(
        RestClient.Builder builder,
        @Value("${services.payment.url:http://localhost:5003}") String paymentBaseUrl,
        @Value("${services.payment.refund-path:/internal/payments/order/{orderId}/refund}") String refundPath,
        @Value("${app.internal-token}") String internalToken
    ) {
        this.restClient = builder
            .baseUrl(paymentBaseUrl)
            .defaultHeader("X-Internal-Token", internalToken)
            .build();
        this.refundPath = refundPath;
    }

    public void executeOrderRefund(Long orderId, BigDecimal amount, String reason) {
        try {
            restClient.post()
                .uri(refundPath, orderId)
                .contentType(MediaType.APPLICATION_JSON)
                .body(Map.of(
                    "amount", amount,
                    "reason", reason != null ? reason : "Customer refund request"
                ))
                .retrieve()
                .toBodilessEntity();
            log.info("Successfully executed payment refund for order {} (amount: {})", orderId, amount);
        } catch (RestClientResponseException ex) {
            log.error("Payment refund failed for order {}: {} - {}", orderId, ex.getStatusCode(), ex.getResponseBodyAsString());
            throw new CustomException(
                "Payment gateway refund failed: " + ex.getResponseBodyAsString(),
                HttpStatus.valueOf(ex.getStatusCode().value()),
                "PAYMENT_REFUND_FAILED"
            );
        } catch (Exception ex) {
            log.error("Unexpected error contacting payment service for order {}: {}", orderId, ex.getMessage());
            throw new CustomException(
                "Unable to contact payment service: " + ex.getMessage(),
                HttpStatus.BAD_GATEWAY,
                "PAYMENT_SERVICE_UNAVAILABLE"
            );
        }
    }

    public Optional<String> getPaymentStatusByOrderId(Long orderId) {
        if (orderId == null) {
            return Optional.empty();
        }
        try {
            Map<String, Object> response = restClient.get()
                .uri("/internal/payments/order/{orderId}/status", orderId)
                .retrieve()
                .body(new ParameterizedTypeReference<Map<String, Object>>() {});
            if (response == null) {
                return Optional.empty();
            }
            Object dataObj = response.get("data");
            if (dataObj instanceof Map<?, ?> dataMap && dataMap.get("status") != null) {
                return Optional.of(String.valueOf(dataMap.get("status")));
            }
            return Optional.empty();
        } catch (RestClientResponseException ex) {
            if (ex.getStatusCode() == HttpStatus.NOT_FOUND) {
                return Optional.of("NOT_FOUND");
            }
            log.warn("Payment service returned {} on GET /internal/payments/order/{}/status: {}",
                ex.getStatusCode(), orderId, ex.getResponseBodyAsString());
            return Optional.empty();
        } catch (Exception ex) {
            log.warn("Unable to query payment status for order {}: {}", orderId, ex.getMessage());
            return Optional.empty();
        }
    }
}
