package com.securevault.web;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.resource.NoResourceFoundException;

/**
 * The one place errors become responses. Expected failures (ApiException) keep their
 * status and message. Anything else is a bug: it is logged with its stack trace here,
 * and the client gets a 500 with the endpoint's @FaultMessage text, never the stack.
 */
@RestControllerAdvice
public class ApiExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);

    @ExceptionHandler(ApiException.class)
    ResponseEntity<ProblemDetail> expected(ApiException e) {
        return ResponseEntity.status(e.status()).body(Faults.problem(e.status(), e.getMessage()));
    }

    /** Malformed JSON, a missing body, or a value of the wrong type ("5" where a number belongs). */
    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<ProblemDetail> unreadable(HttpMessageNotReadableException e) {
        if (e.getCause() instanceof BodySizeLimitFilter.BodyTooLargeException) {
            return tooLarge();
        }
        return ResponseEntity.badRequest().body(Faults.problem(HttpStatus.BAD_REQUEST, "Malformed JSON body."));
    }

    @ExceptionHandler(BodySizeLimitFilter.BodyTooLargeException.class)
    ResponseEntity<ProblemDetail> bodyTooLarge() {
        return tooLarge();
    }

    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    ResponseEntity<ProblemDetail> unsupportedType() {
        return ResponseEntity.status(HttpStatus.UNSUPPORTED_MEDIA_TYPE)
                .body(Faults.problem(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "Send the body as JSON."));
    }

    @ExceptionHandler(MissingServletRequestParameterException.class)
    ResponseEntity<ProblemDetail> missingParameter(MissingServletRequestParameterException e) {
        return ResponseEntity.badRequest()
                .body(Faults.problem(HttpStatus.BAD_REQUEST, e.getParameterName() + " is required."));
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    ResponseEntity<ProblemDetail> wrongMethod() {
        return ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED)
                .body(Faults.problem(HttpStatus.METHOD_NOT_ALLOWED, "Method not allowed."));
    }

    @ExceptionHandler(NoResourceFoundException.class)
    ResponseEntity<ProblemDetail> noSuchRoute() {
        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Faults.problem(HttpStatus.NOT_FOUND, "Not found."));
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<ProblemDetail> unexpected(Exception e, HandlerMethod handler) {
        FaultMessage message = handler == null ? null : handler.getMethodAnnotation(FaultMessage.class);
        String fault = message == null ? "Internal server error." : message.value();
        log.error("{} failed", handler == null ? "request" : handler.getShortLogMessage(), e);
        return ResponseEntity.internalServerError().body(Faults.problem(HttpStatus.INTERNAL_SERVER_ERROR, fault));
    }

    private static ResponseEntity<ProblemDetail> tooLarge() {
        return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE)
                .body(Faults.problem(HttpStatus.PAYLOAD_TOO_LARGE, "Request body too large."));
    }
}
