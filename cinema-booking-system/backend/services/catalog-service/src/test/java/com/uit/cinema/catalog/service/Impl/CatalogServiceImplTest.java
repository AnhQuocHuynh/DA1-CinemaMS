package com.uit.cinema.catalog.service.Impl;

import com.uit.cinema.catalog.dto.response.CatalogSearchResponse;
import com.uit.cinema.catalog.dto.response.EventResponse;
import com.uit.cinema.catalog.dto.response.MovieResponse;
import com.uit.cinema.catalog.entity.Event;
import com.uit.cinema.catalog.entity.Genre;
import com.uit.cinema.catalog.entity.Movie;
import com.uit.cinema.catalog.mapper.EventMapper;
import com.uit.cinema.catalog.mapper.MovieMapper;
import com.uit.cinema.catalog.repository.EventRepository;
import com.uit.cinema.catalog.repository.MovieRepository;
import com.uit.cinema.core.exception.CustomException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class CatalogServiceImplTest {

    @Mock
    private MovieRepository movieRepository;

    @Mock
    private EventRepository eventRepository;

    @Mock
    private MovieMapper movieMapper;

    @Mock
    private EventMapper eventMapper;

    @InjectMocks
    private CatalogServiceImpl catalogService;

    @Test
    void search_WithKeyword_ReturnsUnifiedResults() {
        Movie movie = new Movie();
        movie.setId(1L);
        movie.setTitle("Avengers");
        movie.setDescription("Earth's mightiest heroes unite.");

        Event event = new Event();
        event.setId(10L);
        event.setName("Fan Meeting");

        Page<Event> eventPage = new PageImpl<>(List.of(event));

        when(movieRepository.findActiveMoviesForContentSearch(isNull(), isNull(), isNull(), isNull(), any(LocalDate.class)))
                .thenReturn(List.of(movie));
        when(eventRepository.searchEvents(eq("Avengers"), isNull(), isNull(), any(LocalDateTime.class), any(Pageable.class)))
                .thenReturn(eventPage);

        MovieResponse mockMovieResp = new MovieResponse();
        mockMovieResp.setId(1L);
        mockMovieResp.setTitle("Avengers");
        when(movieMapper.toResponse(movie)).thenReturn(mockMovieResp);

        EventResponse mockEventResp = new EventResponse();
        when(eventMapper.toResponse(event)).thenReturn(mockEventResp);

        CatalogSearchResponse response = catalogService.search("Avengers", null, null, null, null, 0, 10);

        assertEquals(1, response.getMovies().size());
        assertEquals("title", response.getMovies().get(0).getMatchedIn());
        assertNotNull(response.getMovies().get(0).getSnippet());
        assertEquals(1, response.getEvents().size());
        assertEquals(1, response.getMovieTotalElements());
        assertEquals(1, response.getEventTotalElements());

        verify(eventRepository).searchEvents(eq("Avengers"), isNull(), isNull(), any(LocalDateTime.class), any(Pageable.class));
    }

    @Test
    void search_MatchesPlotOnlyAndReturnsDescriptionSnippet() {
        Movie plotOnlyMovie = new Movie();
        plotOnlyMovie.setId(2L);
        plotOnlyMovie.setTitle("Interstellar");
        plotOnlyMovie.setDescription("A team of explorers travel through a wormhole in space to save humanity from extinction.");

        when(movieRepository.findActiveMoviesForContentSearch(isNull(), isNull(), isNull(), isNull(), any(LocalDate.class)))
                .thenReturn(List.of(plotOnlyMovie));
        when(eventRepository.searchEvents(eq("wormhole extinction"), isNull(), isNull(), any(LocalDateTime.class), any(Pageable.class)))
                .thenReturn(new PageImpl<>(List.of()));

        MovieResponse resp = new MovieResponse();
        resp.setId(2L);
        resp.setTitle("Interstellar");
        when(movieMapper.toResponse(plotOnlyMovie)).thenReturn(resp);

        CatalogSearchResponse response = catalogService.search("wormhole extinction", null, null, null, null, 0, 10);

        assertEquals(1, response.getMovies().size());
        assertEquals("description", response.getMovies().get(0).getMatchedIn());
        assertTrue(response.getMovies().get(0).getSnippet().contains("wormhole"));
    }

    @Test
    void search_RanksTitleMatchAboveDescriptionMatchAndSupportsVietnameseNoDiacritics() {
        Movie descriptionHit = new Movie();
        descriptionHit.setId(1L);
        descriptionHit.setTitle("Hành Trình Bất Tận");
        descriptionHit.setDescription("Một cuộc chiến sinh tử giữa các vì sao đầy kịch tính.");

        Movie titleHit = new Movie();
        titleHit.setId(2L);
        titleHit.setTitle("Cuộc Chiến Vô Cực");
        titleHit.setDescription("Siêu anh hùng tập hợp bảo vệ vũ trụ.");

        Genre sciFi = new Genre();
        sciFi.setId(5L);
        sciFi.setName("Khoa Học Viễn Tưởng");
        descriptionHit.setGenres(Set.of(sciFi));
        titleHit.setGenres(Set.of(sciFi));

        when(movieRepository.findActiveMoviesForContentSearch(isNull(), isNull(), isNull(), isNull(), any(LocalDate.class)))
                .thenReturn(List.of(descriptionHit, titleHit));
        when(eventRepository.searchEvents(eq("chien cuoc"), isNull(), isNull(), any(LocalDateTime.class), any(Pageable.class)))
                .thenReturn(new PageImpl<>(List.of()));

        MovieResponse descResp = new MovieResponse();
        descResp.setId(1L);
        descResp.setTitle(descriptionHit.getTitle());
        MovieResponse titleResp = new MovieResponse();
        titleResp.setId(2L);
        titleResp.setTitle(titleHit.getTitle());
        when(movieMapper.toResponse(descriptionHit)).thenReturn(descResp);
        when(movieMapper.toResponse(titleHit)).thenReturn(titleResp);

        CatalogSearchResponse response = catalogService.search("chien cuoc", null, null, null, null, 0, 10);

        assertEquals(2, response.getMovies().size());
        assertEquals(2L, response.getMovies().get(0).getId());
        assertEquals("title", response.getMovies().get(0).getMatchedIn());
        assertEquals(1L, response.getMovies().get(1).getId());
        assertEquals("description", response.getMovies().get(1).getMatchedIn());
    }

    @Test
    void search_WithEmptyKeyword_NormalizesToNull() {
        Page<Movie> moviePage = new PageImpl<>(List.of());
        Page<Event> eventPage = new PageImpl<>(List.of());

        when(movieRepository.searchMovies(isNull(), isNull(), isNull(), isNull(), isNull(), any(LocalDate.class), any(Pageable.class)))
                .thenReturn(moviePage);
        when(eventRepository.searchEvents(isNull(), isNull(), isNull(), any(LocalDateTime.class), any(Pageable.class)))
                .thenReturn(eventPage);

        CatalogSearchResponse response = catalogService.search("   ", null, null, null, "ALL", 0, 10);

        assertEquals(0, response.getMovies().size());
        assertEquals(0, response.getEvents().size());
    }

    @Test
    void search_WithShowingStatus_ForwardsNormalizedStatus() {
        when(movieRepository.searchMovies(isNull(), isNull(), isNull(), isNull(), eq("SHOWING"), any(LocalDate.class), any(Pageable.class)))
                .thenReturn(new PageImpl<>(List.of()));
        when(eventRepository.searchEvents(isNull(), isNull(), isNull(), any(LocalDateTime.class), any(Pageable.class)))
                .thenReturn(new PageImpl<>(List.of()));

        catalogService.search(null, null, null, null, "showing", 0, 10);

        verify(movieRepository).searchMovies(isNull(), isNull(), isNull(), isNull(), eq("SHOWING"), any(LocalDate.class), any(Pageable.class));
    }

    @Test
    void search_WithUnknownStatus_Rejects() {
        assertThrows(CustomException.class, () -> catalogService.search(null, null, null, null, "LATER", 0, 10));
    }
}
