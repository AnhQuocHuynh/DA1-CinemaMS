package com.uit.cinema.booking.security;

import com.uit.cinema.core.exception.CustomException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AuthenticatedUserIdResolverTest {

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
        RequestContextHolder.resetRequestAttributes();
    }

    @Test
    void jwtModeUsesSignedClaimAndRejectsMismatchedRequestValue() {
        authenticate(42L, "CUSTOMER");
        AuthenticatedUserIdResolver resolver = new AuthenticatedUserIdResolver(true);

        assertThat(resolver.resolveSelf(null)).isEqualTo(42L);
        assertThat(resolver.resolveSelf(42L)).isEqualTo(42L);
        assertThatThrownBy(() -> resolver.resolveSelf(99L))
            .isInstanceOfSatisfying(CustomException.class, exception -> {
                assertThat(exception.getStatus().value()).isEqualTo(403);
                assertThat(exception.getErrorCode()).isEqualTo("USER_ID_MISMATCH");
            });
    }

    @Test
    void missingApplicationMappingFailsWithStableAvailabilityError() {
        authenticate(null, "CUSTOMER");
        AuthenticatedUserIdResolver resolver = new AuthenticatedUserIdResolver(true);

        assertThatThrownBy(() -> resolver.resolveSelf(null))
            .isInstanceOfSatisfying(CustomException.class, exception -> {
                assertThat(exception.getStatus().value()).isEqualTo(503);
                assertThat(exception.getErrorCode()).isEqualTo("USER_ID_MAPPING_UNAVAILABLE");
            });
    }

    @Test
    void privilegedRoleCanAccessExplicitUserWhileCompatibilityModePreservesLegacyId() {
        authenticate(null, "ADMIN");
        assertThat(new AuthenticatedUserIdResolver(true).authorizeRequestedUser(99L)).isEqualTo(99L);

        SecurityContextHolder.clearContext();
        assertThat(new AuthenticatedUserIdResolver(false).resolveSelf(7L)).isEqualTo(7L);
    }

    @Test
    void currentStaffCinemaIdUsesHeaderOrClaimForStaffAndIgnoresAdminOrCustomer() {
        AuthenticatedUserIdResolver resolver = new AuthenticatedUserIdResolver(true);

        authenticateWithCinema(10L, "STAFF", null);
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.addHeader("X-Cinema-Id", "3");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        assertThat(resolver.currentStaffCinemaId()).contains(3L);

        RequestContextHolder.resetRequestAttributes();
        authenticateWithCinema(10L, "STAFF", "7");
        assertThat(resolver.currentStaffCinemaId()).contains(7L);

        MockHttpServletRequest invalidHeaderRequest = new MockHttpServletRequest();
        invalidHeaderRequest.addHeader("X-Cinema-Id", "not-a-number");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(invalidHeaderRequest));
        assertThat(resolver.currentStaffCinemaId()).isEmpty();

        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        authenticateWithCinema(11L, "ADMIN", "3");
        assertThat(resolver.currentStaffCinemaId()).isEmpty();

        authenticateWithCinema(12L, "CUSTOMER", "3");
        assertThat(resolver.currentStaffCinemaId()).isEmpty();
    }

    private void authenticate(Long userId, String role) {
        authenticateWithCinema(userId, role, null);
    }

    private void authenticateWithCinema(Long userId, String role, String cinemaId) {
        Jwt.Builder jwt = Jwt.withTokenValue("test-token")
            .header("alg", "RS256")
            .subject("keycloak-subject")
            .issuedAt(Instant.now().minusSeconds(30))
            .expiresAt(Instant.now().plusSeconds(300));
        if (userId != null) {
            jwt.claim("user_id", userId);
        }
        if (cinemaId != null) {
            jwt.claim("cinema_id", cinemaId);
        }
        SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(
            jwt.build(),
            List.of(new SimpleGrantedAuthority("ROLE_" + role))
        ));
    }
}
