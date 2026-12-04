package com.securevault.health;

import java.util.Map;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The liveness answer the frontend, nginx and Render already use. Readiness, which also
 * checks the database and Redis, is Spring Actuator's /actuator/health/readiness.
 */
@RestController
public class HealthController {

    @GetMapping("/api/health")
    Map<String, String> health() {
        return Map.of("status", "ok");
    }
}
