package com.securevault.asset;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Runs the sweeper every 60 seconds, starting at boot. A fixedDelay job runs on one
 * thread and the next run starts only after this one returns, so runs never overlap.
 * Exists only when vault.sweeper is true; a condition on the bean, because Spring
 * conditions do not apply to single @Scheduled methods.
 */
@Component
@EnableScheduling
@ConditionalOnProperty(name = "vault.sweeper", havingValue = "true")
class SweeperSchedule {

    private final Sweeper sweeper;

    SweeperSchedule(Sweeper sweeper) {
        this.sweeper = sweeper;
    }

    @Scheduled(initialDelay = 0, fixedDelay = 60_000)
    void tick() {
        sweeper.run();
    }
}
