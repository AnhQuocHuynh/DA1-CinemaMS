package com.uit.cinema.showtime.controller;

import com.uit.cinema.showtime.config.InternalApiSecurityFilter;
import com.uit.cinema.showtime.config.ShowtimeSecurityConfig;
import com.uit.cinema.showtime.service.SeatReservationService;
import com.uit.cinema.showtime.service.ShowtimeService;
import com.uit.cinema.showtime.service.contract.ShowtimeScheduleView;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.web.servlet.MockMvc;

import java.time.LocalDateTime;
import java.util.List;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(
    controllers = ShowtimeInternalController.class,
    properties = {
        "app.internal-token=test-internal-secret",
        "cinema.security.jwt.enabled=false"
    }
)
@ContextConfiguration(classes = {
    ShowtimeSecurityConfig.class,
    InternalApiSecurityFilter.class,
    ShowtimeInternalController.class
})
class ShowtimeInternalControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private SeatReservationService seatReservationService;

    @MockBean
    private ShowtimeService showtimeService;

    @Test
    void getSchedulesBatch_requiresValidInternalTokenAndReturnsSchedules() throws Exception {
        LocalDateTime start = LocalDateTime.of(2026, 10, 25, 20, 0);
        LocalDateTime end = LocalDateTime.of(2026, 10, 25, 22, 0);
        when(seatReservationService.findSchedules(List.of(10L, 11L))).thenReturn(List.of(
            new ShowtimeScheduleView(10L, 1L, null, 2L, start, end, "ENDED"),
            new ShowtimeScheduleView(11L, 3L, null, 4L, start.plusDays(30), end.plusDays(30), "SCHEDULED")
        ));

        mockMvc.perform(post("/internal/showtimes/schedules/batch")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"showtimeIds\":[10,11]}"))
            .andExpect(status().isUnauthorized());

        mockMvc.perform(post("/internal/showtimes/schedules/batch")
                .header("X-Internal-Token", "wrong-token")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"showtimeIds\":[10,11]}"))
            .andExpect(status().isUnauthorized());

        mockMvc.perform(post("/internal/showtimes/schedules/batch")
                .header("X-Internal-Token", "test-internal-secret")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"showtimeIds\":[10,11]}"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.success").value(true))
            .andExpect(jsonPath("$.data[0].showtimeId").value(10))
            .andExpect(jsonPath("$.data[0].status").value("ENDED"))
            .andExpect(jsonPath("$.data[1].showtimeId").value(11));
    }
}
