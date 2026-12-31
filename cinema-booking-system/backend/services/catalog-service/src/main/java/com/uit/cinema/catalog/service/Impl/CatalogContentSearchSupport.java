package com.uit.cinema.catalog.service.Impl;

import com.uit.cinema.catalog.entity.Genre;
import com.uit.cinema.catalog.entity.Movie;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

final class CatalogContentSearchSupport {

    private static final Pattern COMBINING_DIACRITICS = Pattern.compile("\\p{InCombiningDiacriticalMarks}+");
    private static final Pattern NON_ALPHANUMERIC = Pattern.compile("[^a-z0-9]+");
    private static final int SNIPPET_MAX_LENGTH = 160;

    private CatalogContentSearchSupport() {
    }

    record RankedMovie(Movie movie, int score, String matchedIn, String snippet) {
    }

    static Page<RankedMovie> rankAndPage(List<Movie> candidates, String rawKeyword, Pageable pageable) {
        if (candidates == null || candidates.isEmpty()) {
            return Page.empty(pageable);
        }
        String normalizedQuery = normalize(rawKeyword);
        List<String> tokens = tokenize(normalizedQuery);
        if (normalizedQuery.isEmpty() || tokens.isEmpty()) {
            return Page.empty(pageable);
        }

        List<RankedMovie> matched = new ArrayList<>();
        for (Movie movie : candidates) {
            RankedMovie ranked = scoreMovie(movie, normalizedQuery, tokens);
            if (ranked != null) {
                matched.add(ranked);
            }
        }

        matched.sort(
            Comparator.comparingInt(RankedMovie::score).reversed()
                .thenComparing(r -> r.movie().getId(), Comparator.nullsLast(Comparator.naturalOrder()))
        );

        int total = matched.size();
        int start = (int) Math.min(pageable.getOffset(), total);
        int end = Math.min(start + pageable.getPageSize(), total);
        return new PageImpl<>(matched.subList(start, end), pageable, total);
    }

    private static RankedMovie scoreMovie(Movie movie, String normalizedQuery, List<String> tokens) {
        String title = normalize(movie.getTitle());
        String description = normalize(movie.getDescription());
        String aiSummary = normalize(movie.getAiSummary());
        String genres = movie.getGenres() == null
            ? ""
            : movie.getGenres().stream()
                .map(Genre::getName)
                .filter(Objects::nonNull)
                .map(CatalogContentSearchSupport::normalize)
                .collect(Collectors.joining(" "));
        String people = normalize(
            (movie.getDirector() == null ? "" : movie.getDirector()) + " "
                + (movie.getActors() == null ? "" : movie.getActors())
        );

        String plotCombined = (description + " " + aiSummary).trim();
        String fullCorpus = (title + " " + plotCombined + " " + genres + " " + people).trim();

        boolean titlePhrase = !title.isEmpty() && title.contains(normalizedQuery);
        boolean titleAllTokens = !title.isEmpty() && containsAllTokens(title, tokens);
        boolean plotPhrase = !plotCombined.isEmpty() && plotCombined.contains(normalizedQuery);
        boolean plotAllTokens = !plotCombined.isEmpty() && containsAllTokens(plotCombined, tokens);
        boolean genreMatch = !genres.isEmpty() && (genres.contains(normalizedQuery) || containsAllTokens(genres, tokens));
        boolean corpusAllTokens = !fullCorpus.isEmpty() && containsAllTokens(fullCorpus, tokens);

        int score = 0;
        String matchedIn = null;

        if (titlePhrase) {
            score = 300;
            matchedIn = "title";
        } else if (titleAllTokens) {
            score = 240;
            matchedIn = "title";
        } else if (plotPhrase) {
            score = 160;
            matchedIn = "description";
        } else if (plotAllTokens) {
            score = 130;
            matchedIn = "description";
        } else if (genreMatch) {
            score = 90;
            matchedIn = "genre";
        } else if (corpusAllTokens) {
            score = 70;
            matchedIn = anyTokenIn(title, tokens) ? "title" : "description";
        } else {
            return null;
        }

        if (plotPhrase || plotAllTokens) {
            score += 10;
        }
        String snippet = buildSnippet(movie.getDescription(), movie.getAiSummary(), tokens);
        return new RankedMovie(movie, score, matchedIn, snippet);
    }

    private static boolean containsAllTokens(String haystack, List<String> tokens) {
        for (String token : tokens) {
            if (!haystack.contains(token)) {
                return false;
            }
        }
        return true;
    }

    private static boolean anyTokenIn(String haystack, List<String> tokens) {
        for (String token : tokens) {
            if (haystack.contains(token)) {
                return true;
            }
        }
        return false;
    }

    static String buildSnippet(String description, String aiSummary, List<String> tokens) {
        String source = (description != null && !description.isBlank())
            ? description.trim()
            : (aiSummary != null && !aiSummary.isBlank() ? aiSummary.trim() : null);
        if (source == null) {
            return null;
        }
        if (source.length() <= SNIPPET_MAX_LENGTH) {
            return source;
        }

        int matchIndex = findFirstTokenIndex(source, tokens);
        if (matchIndex < 0) {
            return source.substring(0, SNIPPET_MAX_LENGTH).trim() + "...";
        }

        int half = SNIPPET_MAX_LENGTH / 2;
        int start = Math.max(0, matchIndex - half);
        int end = Math.min(source.length(), start + SNIPPET_MAX_LENGTH);
        if (end - start < SNIPPET_MAX_LENGTH && start > 0) {
            start = Math.max(0, end - SNIPPET_MAX_LENGTH);
        }

        String excerpt = source.substring(start, end).trim();
        String prefix = start > 0 ? "..." : "";
        String suffix = end < source.length() ? "..." : "";
        return prefix + excerpt + suffix;
    }

    private static int findFirstTokenIndex(String source, List<String> tokens) {
        String normalizedSource = normalizePreservingLength(source);
        int best = -1;
        for (String token : tokens) {
            int idx = normalizedSource.indexOf(token);
            if (idx >= 0 && (best < 0 || idx < best)) {
                best = idx;
            }
        }
        return best;
    }

    private static String normalizePreservingLength(String input) {
        StringBuilder sb = new StringBuilder(input.length());
        for (int i = 0; i < input.length(); i++) {
            char c = input.charAt(i);
            if (c == 'đ' || c == 'Đ') {
                sb.append('d');
            } else {
                String decomposed = Normalizer.normalize(String.valueOf(c), Normalizer.Form.NFD);
                String stripped = COMBINING_DIACRITICS.matcher(decomposed).replaceAll("");
                sb.append(stripped.isEmpty() ? ' ' : Character.toLowerCase(stripped.charAt(0)));
            }
        }
        return sb.toString();
    }

    static String normalize(String input) {
        if (input == null || input.isBlank()) {
            return "";
        }
        String folded = input.replace('đ', 'd').replace('Đ', 'D');
        String decomposed = Normalizer.normalize(folded, Normalizer.Form.NFD);
        String withoutDiacritics = COMBINING_DIACRITICS.matcher(decomposed).replaceAll("");
        return NON_ALPHANUMERIC.matcher(withoutDiacritics.toLowerCase(Locale.ROOT)).replaceAll(" ").trim();
    }

    static List<String> tokenize(String normalizedQuery) {
        if (normalizedQuery == null || normalizedQuery.isBlank()) {
            return List.of();
        }
        return Arrays.stream(normalizedQuery.split("\\s+"))
            .filter(t -> !t.isBlank())
            .distinct()
            .toList();
    }
}
