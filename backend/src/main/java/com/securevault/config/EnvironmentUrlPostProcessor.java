package com.securevault.config;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.env.EnvironmentPostProcessor;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;

/**
 * Hosting platforms hand out a database as one URL, for example
 *   DATABASE_URL=postgresql://user:password@host:5432/vault_db?schema=public
 * and Redis as REDIS_URL=rediss://default:password@host:6379.
 * Spring wants a JDBC URL with the user and password apart, so this runs before the
 * application starts and adds spring.datasource.* and spring.data.redis.url.
 * Settings given directly as spring.* properties win, because this source is added last.
 */
public class EnvironmentUrlPostProcessor implements EnvironmentPostProcessor {

    @Override
    public void postProcessEnvironment(ConfigurableEnvironment environment, SpringApplication application) {
        Map<String, Object> derived = new HashMap<>();

        String databaseUrl = environment.getProperty("DATABASE_URL");
        if (databaseUrl != null && !databaseUrl.isBlank() && environment.getProperty("spring.datasource.url") == null) {
            derived.putAll(jdbcSettings(databaseUrl));
        }

        String redisUrl = environment.getProperty("REDIS_URL");
        if (redisUrl != null && !redisUrl.isBlank()) {
            derived.put("spring.data.redis.url", redisUrl);
        }

        if (!derived.isEmpty()) {
            environment.getPropertySources().addLast(new MapPropertySource("vaultEnvironmentUrls", derived));
        }
    }

    /** postgresql://user:pass@host:port/db?schema=public  becomes  jdbc:postgresql://host:port/db plus user and password. */
    static Map<String, Object> jdbcSettings(String databaseUrl) {
        URI uri = URI.create(databaseUrl);
        String scheme = uri.getScheme();
        if (!"postgresql".equals(scheme) && !"postgres".equals(scheme)) {
            throw new IllegalStateException("DATABASE_URL must start with postgresql://");
        }
        int port = uri.getPort() == -1 ? 5432 : uri.getPort();
        StringBuilder jdbc = new StringBuilder("jdbc:postgresql://").append(uri.getHost()).append(':').append(port)
                .append(uri.getRawPath());
        String query = uri.getRawQuery();
        if (query != null) {
            // Prisma's "schema=public" is called "currentSchema" by the JDBC driver.
            String converted = query.replace("schema=", "currentSchema=");
            jdbc.append('?').append(converted);
        }

        Map<String, Object> settings = new HashMap<>();
        settings.put("spring.datasource.url", jdbc.toString());
        String userInfo = uri.getRawUserInfo();
        if (userInfo != null) {
            int colon = userInfo.indexOf(':');
            String user = colon >= 0 ? userInfo.substring(0, colon) : userInfo;
            settings.put("spring.datasource.username", URLDecoder.decode(user, StandardCharsets.UTF_8));
            if (colon >= 0) {
                settings.put("spring.datasource.password",
                        URLDecoder.decode(userInfo.substring(colon + 1), StandardCharsets.UTF_8));
            }
        }
        return settings;
    }
}
