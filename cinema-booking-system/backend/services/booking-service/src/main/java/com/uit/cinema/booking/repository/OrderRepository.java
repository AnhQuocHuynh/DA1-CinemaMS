package com.uit.cinema.booking.repository;

import com.uit.cinema.booking.entity.Order;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

@Repository
public interface OrderRepository extends JpaRepository<Order, Long> {

    List<Order> findByUserIdOrderByCreatedAtDesc(Long userId);

    boolean existsByUserIdAndVoucherIdAndStatusIn(Long userId, Long voucherId, List<Order.OrderStatus> statuses);

    List<Order> findByStatus(Order.OrderStatus status);

    List<Order> findByStatusOrderByCreatedAtDesc(Order.OrderStatus status);

    Optional<Order> findByPaymentTransactionId(String paymentTransactionId);

    boolean existsByUserIdAndShowtimeIdAndStatus(Long userId, Long showtimeId, Order.OrderStatus status);

    Optional<Order> findByUserIdAndShowtimeIdAndStatus(Long userId, Long showtimeId, Order.OrderStatus status);

    List<Order> findByCreatedAtBetweenOrderByCreatedAtDesc(LocalDateTime start, LocalDateTime end);

    long countByCreatedAtBetween(LocalDateTime start, LocalDateTime end);

    List<Order> findByStatusAndCreatedAtBefore(Order.OrderStatus status, LocalDateTime cutoff);
}
