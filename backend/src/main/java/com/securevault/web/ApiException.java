package com.securevault.web;

import org.springframework.http.HttpStatus;

/**
 * An expected failure with the status and the message the client should see.
 * Thrown anywhere in a request; ApiExceptionHandler turns it into the response.
 * The message must be safe to show: never put internal details in it.
 */
public class ApiException extends RuntimeException {

    private final HttpStatus status;

    public ApiException(HttpStatus status, String fault) {
        super(fault);
        this.status = status;
    }

    public HttpStatus status() {
        return status;
    }

    public static ApiException badRequest(String fault) {
        return new ApiException(HttpStatus.BAD_REQUEST, fault);
    }

    public static ApiException unauthorized(String fault) {
        return new ApiException(HttpStatus.UNAUTHORIZED, fault);
    }

    public static ApiException forbidden(String fault) {
        return new ApiException(HttpStatus.FORBIDDEN, fault);
    }

    public static ApiException notFound(String fault) {
        return new ApiException(HttpStatus.NOT_FOUND, fault);
    }

    public static ApiException conflict(String fault) {
        return new ApiException(HttpStatus.CONFLICT, fault);
    }
}
