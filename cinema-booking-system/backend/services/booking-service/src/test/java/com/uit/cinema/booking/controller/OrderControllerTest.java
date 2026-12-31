package com.uit.cinema.booking.controller;

import com.uit.cinema.booking.dto.response.OrderResponse;
import com.uit.cinema.booking.entity.Order;
import com.uit.cinema.booking.mapper.OrderResponseMapper;
import com.uit.cinema.booking.security.AuthenticatedUserIdResolver;
import com.uit.cinema.booking.security.BookingAuthorizationService;
import com.uit.cinema.booking.service.OrderService;
import com.uit.cinema.booking.service.PaymentService;
import com.uit.cinema.core.exception.CustomException;
import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class OrderControllerTest {

    private final OrderService orderService = mock(OrderService.class);
    private final PaymentService paymentService = mock(PaymentService.class);
    private final OrderResponseMapper mapper = mock(OrderResponseMapper.class);
    private final AuthenticatedUserIdResolver userIdResolver = mock(AuthenticatedUserIdResolver.class);
    private final BookingAuthorizationService authorizationService = mock(BookingAuthorizationService.class);

    @Test
    void payOrder_whenDirectPayDisabledAndNotAdmin_isForbidden() {
        when(userIdResolver.hasAnyRole("ADMIN")).thenReturn(false);
        OrderController controller = new OrderController(
            orderService, paymentService, mapper, userIdResolver, authorizationService, false);

        CustomException ex = assertThrows(
            CustomException.class,
            () -> controller.payOrder(10L, Map.of("paymentMethod", "STRIPE", "transactionId", "fake"))
        );

        assertEquals("DIRECT_HTTP_PAY_DISABLED", ex.getErrorCode());
        verifyNoInteractions(paymentService);
    }

    @Test
    void payOrder_whenAdmin_allowsFallbackPayment() {
        when(userIdResolver.hasAnyRole("ADMIN")).thenReturn(true);
        Order order = new Order();
        OrderResponse response = OrderResponse.builder().id(10L).build();
        when(paymentService.processPayment(10L, "CASH", "txn-1")).thenReturn(order);
        when(mapper.toResponse(order)).thenReturn(response);

        OrderController controller = new OrderController(
            orderService, paymentService, mapper, userIdResolver, authorizationService, false);

        var result = controller.payOrder(10L, Map.of("paymentMethod", "CASH", "transactionId", "txn-1"));

        assertEquals(10L, result.getBody().getId());
        verify(authorizationService).requireOrderAccess(10L);
        verify(paymentService).processPayment(10L, "CASH", "txn-1");
    }
}
