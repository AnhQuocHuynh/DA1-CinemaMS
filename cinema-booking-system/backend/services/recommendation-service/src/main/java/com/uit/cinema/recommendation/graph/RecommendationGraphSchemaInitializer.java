package com.uit.cinema.recommendation.graph;

import org.neo4j.driver.Driver;
import org.neo4j.driver.Session;
import org.neo4j.driver.exceptions.ServiceUnavailableException;
import org.neo4j.driver.exceptions.SessionExpiredException;
import org.neo4j.driver.exceptions.TransientException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

@Component
@ConditionalOnProperty(name = "recommendation.graph.enabled", havingValue = "true")
public class RecommendationGraphSchemaInitializer implements InitializingBean {

    private static final Logger log = LoggerFactory.getLogger(RecommendationGraphSchemaInitializer.class);

    private static final List<String> CONSTRAINTS = List.of(
        "CREATE CONSTRAINT recommendation_event_id IF NOT EXISTS FOR (event:ProcessedEvent) REQUIRE event.eventId IS UNIQUE",
        "CREATE CONSTRAINT recommendation_user_id IF NOT EXISTS FOR (user:User) REQUIRE user.userId IS UNIQUE",
        "CREATE CONSTRAINT recommendation_movie_id IF NOT EXISTS FOR (movie:Movie) REQUIRE movie.movieId IS UNIQUE",
        "CREATE CONSTRAINT recommendation_genre_name IF NOT EXISTS FOR (genre:Genre) REQUIRE genre.name IS UNIQUE",
        "CREATE CONSTRAINT recommendation_order_id IF NOT EXISTS FOR (order:OrderInteraction) REQUIRE order.orderId IS UNIQUE",
        "CREATE CONSTRAINT recommendation_review_id IF NOT EXISTS FOR (review:ReviewInteraction) REQUIRE review.reviewId IS UNIQUE"
    );

    private final Driver driver;
    private final AtomicBoolean initialized = new AtomicBoolean(false);

    public RecommendationGraphSchemaInitializer(Driver driver) {
        this.driver = driver;
    }

    public boolean isInitialized() {
        return initialized.get();
    }

    public void ensureInitialized() {
        if (initialized.get()) {
            return;
        }
        synchronized (this) {
            if (initialized.get()) {
                return;
            }
            driver.verifyConnectivity();
            try (Session session = driver.session()) {
                session.executeWriteWithoutResult(transaction ->
                    CONSTRAINTS.forEach(statement -> transaction.run(statement).consume())
                );
            }
            initialized.set(true);
            log.info("Neo4j recommendation schema constraints initialized.");
        }
    }

    public boolean tryInitialize() {
        if (initialized.get()) {
            return true;
        }
        try {
            ensureInitialized();
            return true;
        } catch (ServiceUnavailableException | SessionExpiredException | TransientException exception) {
            log.warn("Neo4j unavailable during schema initialization; will retry: {}", exception.getMessage());
            return false;
        }
    }

    @Override
    public void afterPropertiesSet() {
        tryInitialize();
    }

    @Scheduled(
        fixedDelayString = "${recommendation.graph.schema-init-retry-ms:5000}",
        initialDelayString = "${recommendation.graph.schema-init-retry-ms:5000}"
    )
    public void retryInitializeIfNeeded() {
        if (initialized.get()) {
            return;
        }
        tryInitialize();
    }
}
