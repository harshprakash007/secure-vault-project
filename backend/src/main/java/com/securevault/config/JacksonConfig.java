package com.securevault.config;

import java.io.IOException;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;

import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.databind.JsonSerializer;
import com.fasterxml.jackson.databind.Module;
import com.fasterxml.jackson.databind.SerializerProvider;
import com.fasterxml.jackson.databind.module.SimpleModule;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Times go out exactly as the Express version sent them (JavaScript's toISOString):
 * UTC with milliseconds, for example 2026-12-04T09:30:00.000Z.
 * Spring Boot registers every Jackson Module bean with its ObjectMapper.
 */
@Configuration
public class JacksonConfig {

    static final DateTimeFormatter ISO_MILLIS =
            DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC);

    @Bean
    Module instantsAsIsoMillis() {
        SimpleModule module = new SimpleModule("vault-instants");
        module.addSerializer(Instant.class, new JsonSerializer<>() {
            @Override
            public void serialize(Instant value, JsonGenerator gen, SerializerProvider serializers) throws IOException {
                gen.writeString(ISO_MILLIS.format(value));
            }
        });
        return module;
    }
}
