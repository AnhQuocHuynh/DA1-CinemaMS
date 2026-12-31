package com.uit.cinema.recommendation.graph;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.uit.cinema.recommendation.config.RecommendationGraphConfiguration;
import com.uit.cinema.recommendation.messaging.Neo4jRecommendationEventProjectionStore;
import org.junit.jupiter.api.Test;
import org.neo4j.driver.Driver;
import org.neo4j.driver.Result;
import org.neo4j.driver.Session;
import org.neo4j.driver.TransactionContext;
import org.neo4j.driver.exceptions.AuthenticationException;
import org.neo4j.driver.exceptions.ServiceUnavailableException;
import org.neo4j.driver.exceptions.TransientException;
import org.springframework.boot.actuate.health.Health;
import org.springframework.boot.actuate.health.Status;

import java.net.ServerSocket;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class RecommendationGraphResilienceTest {

    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();

    @Test
    void recommendationNeo4jDriver_doesNotFailFastWhenBrokerUnavailable() throws Exception {
        int unusedPort;
        try (ServerSocket socket = new ServerSocket(0)) {
            unusedPort = socket.getLocalPort();
        }

        Driver driver = new RecommendationGraphConfiguration()
            .recommendationNeo4jDriver("bolt://127.0.0.1:" + unusedPort, "neo4j", "secret", 10);
        try {
            assertThat(driver).isNotNull();
        } finally {
            driver.close();
        }
    }

    @Test
    void schemaInitializer_defersOnServiceUnavailableAndTransientThenRecoversOnRetry() {
        Driver driver = mock(Driver.class);
        Session session = mock(Session.class);
        TransactionContext transaction = mock(TransactionContext.class);
        Result result = mock(Result.class);

        doThrow(new ServiceUnavailableException("down"))
            .doThrow(new TransientException("Neo.TransientError.Database.DatabaseUnavailable", "starting"))
            .doNothing()
            .when(driver).verifyConnectivity();
        when(driver.session()).thenReturn(session);
        when(transaction.run(anyString())).thenReturn(result);
        doAnswer(invocation -> {
            Consumer<TransactionContext> callback = invocation.getArgument(0);
            callback.accept(transaction);
            return null;
        }).when(session).executeWriteWithoutResult(any());

        RecommendationGraphSchemaInitializer initializer = new RecommendationGraphSchemaInitializer(driver);

        initializer.afterPropertiesSet();
        assertThat(initializer.isInitialized()).isFalse();

        initializer.retryInitializeIfNeeded();
        assertThat(initializer.isInitialized()).isFalse();

        initializer.retryInitializeIfNeeded();
        assertThat(initializer.isInitialized()).isTrue();
        verify(transaction, times(6)).run(anyString());

        initializer.retryInitializeIfNeeded();
        verify(driver, times(3)).verifyConnectivity();
        verify(driver, times(1)).session();
    }

    @Test
    void schemaInitializer_propagatesAuthenticationExceptionOnStartup() {
        Driver driver = mock(Driver.class);
        doThrow(new AuthenticationException("Neo.ClientError.Security.Unauthorized", "bad creds"))
            .when(driver).verifyConnectivity();

        RecommendationGraphSchemaInitializer initializer = new RecommendationGraphSchemaInitializer(driver);

        assertThatThrownBy(initializer::afterPropertiesSet)
            .isInstanceOf(AuthenticationException.class);
        assertThat(initializer.isInitialized()).isFalse();
    }

    @Test
    void healthIndicator_reportsDownWhileUnavailableAndUpAfterRecovery() {
        Driver driver = mock(Driver.class);
        Session session = mock(Session.class);
        TransactionContext transaction = mock(TransactionContext.class);
        Result result = mock(Result.class);

        doThrow(new ServiceUnavailableException("down"))
            .doNothing()
            .when(driver).verifyConnectivity();
        when(driver.session()).thenReturn(session);
        when(transaction.run(anyString())).thenReturn(result);
        doAnswer(invocation -> {
            Consumer<TransactionContext> callback = invocation.getArgument(0);
            callback.accept(transaction);
            return null;
        }).when(session).executeWriteWithoutResult(any());

        RecommendationGraphSchemaInitializer initializer = new RecommendationGraphSchemaInitializer(driver);
        RecommendationGraphHealthIndicator indicator = new RecommendationGraphHealthIndicator(driver, initializer);

        Health downHealth = indicator.health();
        assertThat(downHealth.getStatus()).isEqualTo(Status.DOWN);
        assertThat(downHealth.getDetails()).containsEntry("schemaInitialized", false);

        Health upHealth = indicator.health();
        assertThat(upHealth.getStatus()).isEqualTo(Status.UP);
        assertThat(upHealth.getDetails())
            .containsEntry("database", "neo4j")
            .containsEntry("schemaInitialized", true);
    }

    @Test
    void projectionStore_ensuresSchemaInitializedBeforeProjecting() throws Exception {
        Driver driver = mock(Driver.class);
        Session session = mock(Session.class);
        RecommendationGraphSchemaInitializer initializer = mock(RecommendationGraphSchemaInitializer.class);

        doThrow(new ServiceUnavailableException("still starting"))
            .doNothing()
            .when(initializer).ensureInitialized();
        when(driver.session()).thenReturn(session);
        when(session.executeWrite(any())).thenReturn(true);

        Neo4jRecommendationEventProjectionStore store = new Neo4jRecommendationEventProjectionStore(driver, initializer);
        JsonNode event = OBJECT_MAPPER.readTree("""
            {
              "eventId": "550e8400-e29b-41d4-a716-446655440099",
              "eventType": "movie.created",
              "occurredAt": "2026-12-08T08:00:00Z",
              "schemaVersion": 1,
              "source": "catalog-service",
              "payload": {
                "movieId": 10,
                "title": "Resilient Movie",
                "active": true,
                "genreNames": ["Drama"]
              }
            }
            """);

        assertThatThrownBy(() -> store.project(event))
            .isInstanceOf(ServiceUnavailableException.class);
        verifyNoMoreInteractions(driver);

        boolean projected = store.project(event);
        assertThat(projected).isTrue();
        verify(initializer, times(2)).ensureInitialized();
        verify(driver, times(1)).session();
    }
}
