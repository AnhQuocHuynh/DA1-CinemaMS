# Booking Events

Status: version 1 contract. `booking-service` records these messages in its transactional outbox and relays them when its dispatcher is enabled.

All messages use the common [event envelope](README.md#envelope).

## `order.paid`

Exchange: `booking.events`  
Routing key: `order.paid`

```json
{
  "orderId": 1234,
  "userId": 42,
  "showtimeId": 567,
  "movieId": 15,
  "eventId": null,
  "totalAmount": 450000.00,
  "finalAmount": 405000.00,
  "ticketCount": 3,
  "paymentMethod": "CREDIT_CARD",
  "transactionId": "TXN-123456789"
}
```

Exactly one of `movieId` and `eventId` may be present. The Booking service enriches this event from the Showtime schedule before it confirms seats so Recommendation does not need a synchronous Showtime call.

## `order.refunded`

Exchange: `booking.events`  
Routing key: `order.refunded`

```json
{
  "orderId": 1234,
  "userId": 42,
  "showtimeId": 567,
  "finalAmount": 405000.00,
  "ticketCount": 3
}
```

Analytics must use this event to reverse the paid-order projection exactly once.

## `review.created`

Exchange: `booking.events`  
Routing key: `review.created`

```json
{
  "reviewId": 98,
  "userId": 42,
  "movieId": 15,
  "eventId": null,
  "rating": 5,
  "status": "VISIBLE",
  "createdAt": "2026-07-10T12:00:00Z"
}
```

Recommendation currently consumes movie reviews only. Event reviews remain in the contract so downstream consumers do not need a breaking schema change when event recommendations are introduced.

## `order.created`

Exchange: `booking.events`  
Routing key: `order.created`

Published when a `PENDING` order is created so `payment-service` pre-reserves a 10-minute payment slot and initializes `PaymentSagaState`. Analytics and Recommendation do not bind this routing key and ignore it safely if delivered.

## `order.cancelled`

Exchange: `booking.events`  
Routing key: `order.cancelled`

```json
{
  "orderId": 1234,
  "userId": 42,
  "reason": "SEATS_UNAVAILABLE_AFTER_PAYMENT"
}
```

Published when a pending order is superseded (`SEATS_CHANGED`), expired, or compensated after a post-payment seat conflict (`SEATS_UNAVAILABLE_AFTER_PAYMENT`). `payment-service` listens via `OrderCancelledConsumer` and issues an idempotent refund when the payment is already `COMPLETED`.

## `loyalty.points.earned`

Exchange: `booking.events`  
Routing key: `loyalty.points.earned`

Published when an order transitions to `PAID` for an authenticated member (`userId > 0`).
