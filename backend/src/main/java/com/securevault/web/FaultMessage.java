package com.securevault.web;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * The message a client sees if this endpoint fails unexpectedly (a 500).
 * The real error is logged on the server; the client only ever gets this text.
 * Read by ApiExceptionHandler through reflection on the handler method.
 */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
public @interface FaultMessage {
    String value();
}
