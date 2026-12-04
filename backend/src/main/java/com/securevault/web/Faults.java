package com.securevault.web;

import java.io.IOException;

import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;

/**
 * One error format for every response, from controllers and from filters alike:
 * RFC 9457 problem details, plus a "fault" field holding the same message, because
 * that is the field the React frontend reads (error.response.data.fault).
 */
public final class Faults {

    private Faults() {
    }

    public static ProblemDetail problem(HttpStatus status, String fault) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, fault);
        problem.setProperty("fault", fault);
        return problem;
    }

    /** For filters, which run before Spring MVC and so cannot return a ResponseEntity. */
    public static void write(HttpServletResponse response, ObjectMapper json, HttpStatus status, String fault)
            throws IOException {
        response.setStatus(status.value());
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        json.writeValue(response.getOutputStream(), problem(status, fault));
    }
}
