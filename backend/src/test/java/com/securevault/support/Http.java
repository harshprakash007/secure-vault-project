package com.securevault.support;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * A small HTTP client for the tests, built on java.net.http (no extra library).
 * An Http either remembers the cookies the server sets (like a browser, or supertest's
 * agent) or sends a fixed Cookie header (like a thief replaying copied cookies).
 */
public final class Http {

    private static final HttpClient CLIENT = HttpClient.newBuilder()
            .version(HttpClient.Version.HTTP_1_1)
            .followRedirects(HttpClient.Redirect.NEVER)
            .connectTimeout(Duration.ofSeconds(10))
            .build();
    private static final ObjectMapper JSON = new ObjectMapper();

    public record Response(int status, JsonNode body, String text, HttpResponse<String> raw) {

        public String fault() {
            return body.path("fault").asText(null);
        }

        public List<String> setCookies() {
            return raw.headers().allValues("set-cookie");
        }

        /** The cookies this response set, as one Cookie header value ("a=1; b=2"). */
        public String cookieHeader() {
            return setCookies().stream().map(c -> c.split(";", 2)[0]).collect(Collectors.joining("; "));
        }

        public String header(String name) {
            return raw.headers().firstValue(name).orElse(null);
        }
    }

    private final String base;
    private final boolean remember;
    private final Map<String, String> jar = new LinkedHashMap<>();
    private final Map<String, String> headers = new LinkedHashMap<>();

    private Http(String base, boolean remember, String cookieHeader) {
        this.base = base;
        this.remember = remember;
        if (cookieHeader != null && !cookieHeader.isEmpty()) {
            for (String pair : cookieHeader.split(";\\s*")) {
                String[] parts = pair.split("=", 2);
                jar.put(parts[0], parts.length > 1 ? parts[1] : "");
            }
        }
    }

    /** No cookies kept: each request stands alone. */
    public static Http anonymous(String base) {
        return new Http(base, false, null);
    }

    /** Keeps the cookies the server sets, like a browser. */
    public static Http agent(String base) {
        return new Http(base, true, null);
    }

    /** Sends exactly these cookies on every request and ignores new ones. */
    public static Http withCookies(String base, String cookieHeader) {
        return new Http(base, false, cookieHeader);
    }

    public Response get(String path) {
        return send(HttpRequest.newBuilder(uri(path)).GET());
    }

    public Response delete(String path) {
        return send(HttpRequest.newBuilder(uri(path)).DELETE());
    }

    public Response post(String path) {
        return send(HttpRequest.newBuilder(uri(path)).POST(HttpRequest.BodyPublishers.noBody()));
    }

    /** POSTs the value as JSON. Maps may hold any JSON-able value, including null. */
    public Response post(String path, Object body) {
        try {
            return postRaw(path, JSON.writeValueAsString(body), "application/json");
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    public Response postRaw(String path, String body, String contentType) {
        return send(HttpRequest.newBuilder(uri(path))
                .header("Content-Type", contentType)
                .POST(HttpRequest.BodyPublishers.ofString(body)));
    }

    /** PUTs raw bytes to a full URL (a presigned storage link). Returns the status code. */
    public static int put(String url, byte[] body, String contentType) {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(url)).PUT(HttpRequest.BodyPublishers.ofByteArray(body));
        if (contentType != null) {
            request.header("Content-Type", contentType);
        }
        try {
            return CLIENT.send(request.build(), HttpResponse.BodyHandlers.discarding()).statusCode();
        } catch (IOException e) {
            return -1; // storage may close the connection on a refused body
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    /** GETs a full URL (a presigned download link) as bytes. */
    public static HttpResponse<byte[]> fetch(String url) {
        try {
            return CLIENT.send(HttpRequest.newBuilder(URI.create(url)).GET().build(), HttpResponse.BodyHandlers.ofByteArray());
        } catch (IOException e) {
            throw new IllegalStateException(e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    /** The same client, also sending this header on every request. */
    public Http withHeader(String name, String value) {
        headers.put(name, value);
        return this;
    }

    public String cookieHeader() {
        synchronized (jar) {
            return jar.entrySet().stream().map(e -> e.getKey() + "=" + e.getValue()).collect(Collectors.joining("; "));
        }
    }

    private URI uri(String path) {
        return URI.create(base + path);
    }

    private Response send(HttpRequest.Builder request) {
        String cookies = cookieHeader();
        if (!cookies.isEmpty()) {
            request.header("Cookie", cookies);
        }
        headers.forEach(request::header);
        request.timeout(Duration.ofSeconds(60));
        try {
            HttpResponse<String> raw = CLIENT.send(request.build(), HttpResponse.BodyHandlers.ofString());
            if (remember) {
                remember(raw.headers().allValues("set-cookie"));
            }
            JsonNode body = raw.body().isEmpty() ? JSON.createObjectNode() : parse(raw.body());
            return new Response(raw.statusCode(), body, raw.body(), raw);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    private void remember(List<String> setCookies) {
        synchronized (jar) {
            for (String cookie : setCookies) {
                String[] pair = cookie.split(";", 2)[0].split("=", 2);
                boolean cleared = pair.length < 2 || pair[1].isEmpty() || cookie.contains("Max-Age=0");
                if (cleared) {
                    jar.remove(pair[0]);
                } else {
                    jar.put(pair[0], pair[1]);
                }
            }
        }
    }

    private static JsonNode parse(String text) {
        try {
            return JSON.readTree(text);
        } catch (IOException notJson) {
            return JSON.createObjectNode();
        }
    }
}
