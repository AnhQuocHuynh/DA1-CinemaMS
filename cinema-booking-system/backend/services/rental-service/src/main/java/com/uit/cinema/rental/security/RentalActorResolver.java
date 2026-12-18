package com.uit.cinema.rental.security;

import com.uit.cinema.core.exception.CustomException;
import com.uit.cinema.rental.service.RentalModels;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.math.BigDecimal;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;

@Component
public class RentalActorResolver {

    private final boolean jwtEnabled;

    public RentalActorResolver(@Value("${cinema.security.jwt.enabled:false}") boolean jwtEnabled) {
        this.jwtEnabled = jwtEnabled;
    }

    public Long userId(Long requestedUserId) {
        Long headerUserId = headerUserId();
        if (headerUserId != null) {
            if (requestedUserId != null && !requestedUserId.equals(headerUserId)) {
                throw new CustomException("Requested user does not match the authenticated user", HttpStatus.FORBIDDEN, "USER_ID_MISMATCH");
            }
            return headerUserId;
        }
        if (!jwtEnabled) {
            if (requestedUserId == null || requestedUserId <= 0) {
                throw new CustomException("User is required", HttpStatus.BAD_REQUEST, "USER_REQUIRED");
            }
            return requestedUserId;
        }
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (!(authentication instanceof JwtAuthenticationToken jwt) || !authentication.isAuthenticated()) {
            throw new CustomException("Authentication is required", HttpStatus.UNAUTHORIZED, "AUTHENTICATION_REQUIRED");
        }
        Object claim = jwt.getToken().getClaim("user_id");
        try {
            long userId = new BigDecimal(String.valueOf(claim)).longValueExact();
            if (userId <= 0) {
                throw new ArithmeticException("user_id");
            }
            if (requestedUserId != null && requestedUserId != userId) {
                throw new CustomException("Requested user does not match the authenticated user", HttpStatus.FORBIDDEN, "USER_ID_MISMATCH");
            }
            return userId;
        } catch (ArithmeticException | NumberFormatException ex) {
            throw new CustomException("Authenticated user profile mapping is not available", HttpStatus.SERVICE_UNAVAILABLE, "USER_ID_MAPPING_UNAVAILABLE");
        }
    }

    public RentalModels.Actor actor(Long requestedUserId) {
        Long userId = userId(requestedUserId);
        String role = resolveRealmRole();
        Long cinemaId = headerCinemaId();
        if (cinemaId == null) {
            cinemaId = jwtCinemaId();
        }
        return new RentalModels.Actor(userId, role, cinemaId);
    }

    private Long headerUserId() {
        HttpServletRequest request = currentRequest();
        if (request == null) {
            return null;
        }
        String raw = request.getHeader("X-User-Id");
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            long userId = Long.parseLong(raw.trim());
            if (userId <= 0) {
                throw new NumberFormatException("user id");
            }
            return userId;
        } catch (NumberFormatException ex) {
            throw new CustomException("User is required", HttpStatus.BAD_REQUEST, "USER_REQUIRED");
        }
    }

    private Long headerCinemaId() {
        HttpServletRequest request = currentRequest();
        if (request == null) {
            return null;
        }
        String raw = request.getHeader("X-Cinema-Id");
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            long cinemaId = Long.parseLong(raw.trim());
            return cinemaId > 0 ? cinemaId : null;
        } catch (NumberFormatException ex) {
            return null;
        }
    }

    private Long jwtCinemaId() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication instanceof JwtAuthenticationToken jwt && authentication.isAuthenticated()) {
            Object claim = jwt.getToken().getClaim("cinema_id");
            if (claim != null) {
                try {
                    long cinemaId = new BigDecimal(String.valueOf(claim)).longValueExact();
                    return cinemaId > 0 ? cinemaId : null;
                } catch (Exception ignored) {
                }
            }
        }
        return null;
    }

    private String resolveRealmRole() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication != null && authentication.isAuthenticated()) {
            Set<String> authorities = authentication.getAuthorities().stream()
                .map(GrantedAuthority::getAuthority)
                .filter(a -> a != null && a.startsWith("ROLE_"))
                .map(a -> a.substring(5).toUpperCase(Locale.ROOT))
                .collect(Collectors.toSet());
            String canonical = highestRole(authorities);
            if (canonical != null) {
                return canonical;
            }
        }
        if (!jwtEnabled) {
            HttpServletRequest request = currentRequest();
            if (request != null) {
                String rawRoles = request.getHeader("X-User-Roles");
                if (rawRoles != null && !rawRoles.isBlank()) {
                    Set<String> headerRoles = java.util.Arrays.stream(rawRoles.split(","))
                        .map(String::trim)
                        .map(r -> r.startsWith("ROLE_") ? r.substring(5) : r)
                        .map(r -> r.toUpperCase(Locale.ROOT))
                        .collect(Collectors.toSet());
                    String canonical = highestRole(headerRoles);
                    if (canonical != null) {
                        return canonical;
                    }
                }
            }
        }
        return "CUSTOMER";
    }

    private String highestRole(Set<String> roles) {
        if (roles.contains("ADMIN")) {
            return "ADMIN";
        }
        if (roles.contains("STAFF")) {
            return "STAFF";
        }
        if (roles.contains("CUSTOMER")) {
            return "CUSTOMER";
        }
        return null;
    }

    private HttpServletRequest currentRequest() {
        if (!(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attributes)) {
            return null;
        }
        return attributes.getRequest();
    }
}
