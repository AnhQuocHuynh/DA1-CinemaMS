package com.uit.cinema.booking.security;

import com.uit.cinema.core.exception.CustomException;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.math.BigDecimal;
import java.util.Optional;

@Component
public class AuthenticatedUserIdResolver {

    private final boolean jwtEnabled;

    public AuthenticatedUserIdResolver(@Value("${cinema.security.jwt.enabled:false}") boolean jwtEnabled) {
        this.jwtEnabled = jwtEnabled;
    }

    public Long resolveSelf(Long requestedUserId) {
        if (!jwtEnabled) {
            return requireLegacyUserId(requestedUserId);
        }

        Long authenticatedUserId = currentUserId();
        if (requestedUserId != null && !authenticatedUserId.equals(requestedUserId)) {
            throw new CustomException(
                "Requested user does not match the authenticated user",
                HttpStatus.FORBIDDEN,
                "USER_ID_MISMATCH"
            );
        }
        return authenticatedUserId;
    }

    public Long authorizeRequestedUser(Long requestedUserId) {
        if (!jwtEnabled) {
            return requireLegacyUserId(requestedUserId);
        }
        if (hasAnyRole("ADMIN", "STAFF")) {
            return requireLegacyUserId(requestedUserId);
        }
        return resolveSelf(requestedUserId);
    }

    public Long currentUserId() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (!(authentication instanceof JwtAuthenticationToken jwtAuthentication) || !authentication.isAuthenticated()) {
            throw new CustomException(
                "Authentication is required",
                HttpStatus.UNAUTHORIZED,
                "AUTHENTICATION_REQUIRED"
            );
        }

        Object userIdClaim = jwtAuthentication.getToken().getClaim("user_id");
        if (userIdClaim == null) {
            HttpServletRequest request = currentHttpRequest();
            if (request != null) {
                String headerVal = request.getHeader("X-User-Id");
                if (StringUtils.hasText(headerVal)) {
                    userIdClaim = headerVal;
                }
            }
        }

        try {
            long userId = new BigDecimal(String.valueOf(userIdClaim)).longValueExact();
            if (userId <= 0) {
                throw new ArithmeticException("user_id must be positive");
            }
            return userId;
        } catch (ArithmeticException | NumberFormatException exception) {
            throw new CustomException(
                "Authenticated user profile mapping is not available",
                HttpStatus.SERVICE_UNAVAILABLE,
                "USER_ID_MAPPING_UNAVAILABLE"
            );
        }
    }

    private HttpServletRequest currentHttpRequest() {
        var attrs = RequestContextHolder.getRequestAttributes();
        if (attrs instanceof ServletRequestAttributes servletAttrs) {
            return servletAttrs.getRequest();
        }
        return null;
    }

    public boolean hasAnyRole(String... roles) {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !authentication.isAuthenticated()) {
            return false;
        }
        for (String role : roles) {
            boolean matched = authentication.getAuthorities().stream()
                .anyMatch(authority -> authority.getAuthority().equals("ROLE_" + role));
            if (matched) {
                return true;
            }
        }
        return false;
    }

    public boolean isJwtEnabled() {
        return jwtEnabled;
    }

    public Optional<Long> currentStaffCinemaId() {
        if (hasAnyRole("ADMIN") || !hasAnyRole("STAFF")) {
            return Optional.empty();
        }

        Object rawCinemaId = null;
        HttpServletRequest request = currentHttpRequest();
        if (request != null) {
            String headerVal = request.getHeader("X-Cinema-Id");
            if (StringUtils.hasText(headerVal)) {
                rawCinemaId = headerVal.trim();
            }
        }

        if (rawCinemaId == null) {
            Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
            if (authentication instanceof JwtAuthenticationToken jwtAuthentication) {
                Object claimVal = jwtAuthentication.getToken().getClaim("cinema_id");
                if (claimVal != null && StringUtils.hasText(String.valueOf(claimVal))) {
                    rawCinemaId = String.valueOf(claimVal).trim();
                }
            }
        }

        if (rawCinemaId == null) {
            return Optional.empty();
        }

        try {
            long cinemaId = new BigDecimal(String.valueOf(rawCinemaId)).longValueExact();
            return cinemaId > 0 ? Optional.of(cinemaId) : Optional.empty();
        } catch (ArithmeticException | NumberFormatException exception) {
            return Optional.empty();
        }
    }

    private Long requireLegacyUserId(Long userId) {
        if (userId == null || userId <= 0) {
            throw new CustomException("User ID is required", HttpStatus.BAD_REQUEST, "USER_ID_REQUIRED");
        }
        return userId;
    }
}
