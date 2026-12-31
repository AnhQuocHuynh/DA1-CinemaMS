package com.uit.cinema.recommendation.graph;

import org.neo4j.driver.Driver;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.actuate.health.Health;
import org.springframework.boot.actuate.health.HealthIndicator;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

@Component("recommendationGraph")
@ConditionalOnProperty(name = "recommendation.graph.enabled", havingValue = "true")
public class RecommendationGraphHealthIndicator implements HealthIndicator {

    private final Driver driver;
    private final RecommendationGraphSchemaInitializer schemaInitializer;

    public RecommendationGraphHealthIndicator(Driver driver) {
        this(driver, (RecommendationGraphSchemaInitializer) null);
    }

    @Autowired
    public RecommendationGraphHealthIndicator(
        Driver driver,
        ObjectProvider<RecommendationGraphSchemaInitializer> schemaInitializerProvider
    ) {
        this(driver, schemaInitializerProvider != null ? schemaInitializerProvider.getIfAvailable() : null);
    }

    RecommendationGraphHealthIndicator(
        Driver driver,
        RecommendationGraphSchemaInitializer schemaInitializer
    ) {
        this.driver = driver;
        this.schemaInitializer = schemaInitializer;
    }

    @Override
    public Health health() {
        try {
            driver.verifyConnectivity();
            if (schemaInitializer == null) {
                return Health.up().withDetail("database", "neo4j").build();
            }
            if (!schemaInitializer.isInitialized()) {
                schemaInitializer.tryInitialize();
            }
            if (schemaInitializer.isInitialized()) {
                return Health.up()
                    .withDetail("database", "neo4j")
                    .withDetail("schemaInitialized", true)
                    .build();
            }
            return Health.down()
                .withDetail("database", "neo4j")
                .withDetail("schemaInitialized", false)
                .build();
        } catch (RuntimeException exception) {
            Health.Builder builder = Health.down(exception).withDetail("database", "neo4j");
            if (schemaInitializer != null) {
                builder.withDetail("schemaInitialized", schemaInitializer.isInitialized());
            }
            return builder.build();
        }
    }
}
