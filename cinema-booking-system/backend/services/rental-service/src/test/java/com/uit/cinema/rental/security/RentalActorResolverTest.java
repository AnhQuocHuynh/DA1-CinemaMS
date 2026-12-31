package com.uit.cinema.rental.security;

import com.uit.cinema.core.exception.CustomException;
import com.uit.cinema.rental.service.RentalModels;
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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class RentalActorResolverTest {

    @AfterEach
    void tearDown() {
        RequestContextHolder.resetRequestAttributes();
        SecurityContextHolder.clearContext();
    }

    @Test
    void actor_readsGatewayHeadersForZeroHopStaffScope() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.addHeader("X-User-Id", "42");
        request.addHeader("X-User-Roles", "CUSTOMER,STAFF");
        request.addHeader("X-Cinema-Id", "3");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));

        RentalActorResolver resolver = new RentalActorResolver(false);
        RentalModels.Actor actor = resolver.actor(null);

        assertEquals(42L, actor.userId());
        assertEquals("STAFF", actor.realmRole());
        assertEquals(3L, actor.cinemaId());
        assertTrue(actor.staffOf(3L));
        assertTrue(actor.canManage(3L));
    }

    @Test
    void actor_readsJwtClaimsWhenJwtEnabled() {
        Jwt jwt = Jwt.withTokenValue("token")
            .header("alg", "RS256")
            .subject("kc-uuid")
            .claim("user_id", 77)
            .claim("cinema_id", 5)
            .issuedAt(Instant.now())
            .expiresAt(Instant.now().plusSeconds(300))
            .build();
        JwtAuthenticationToken auth = new JwtAuthenticationToken(
            jwt,
            List.of(new SimpleGrantedAuthority("ROLE_STAFF"))
        );
        SecurityContextHolder.getContext().setAuthentication(auth);

        RentalActorResolver resolver = new RentalActorResolver(true);
        RentalModels.Actor actor = resolver.actor(null);

        assertEquals(77L, actor.userId());
        assertEquals("STAFF", actor.realmRole());
        assertEquals(5L, actor.cinemaId());
    }

    @Test
    void actor_defaultsToCustomerWhenNoRolesPresent() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.addHeader("X-User-Id", "15");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));

        RentalActorResolver resolver = new RentalActorResolver(false);
        RentalModels.Actor actor = resolver.actor(null);

        assertEquals(15L, actor.userId());
        assertEquals("CUSTOMER", actor.realmRole());
        assertNull(actor.cinemaId());
    }

    @Test
    void userId_rejectsConflictingRequestedUserId() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.addHeader("X-User-Id", "15");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));

        RentalActorResolver resolver = new RentalActorResolver(false);
        CustomException ex = assertThrows(CustomException.class, () -> resolver.userId(99L));

        assertEquals("USER_ID_MISMATCH", ex.getErrorCode());
    }
}
