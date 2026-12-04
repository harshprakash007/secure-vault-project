package com.securevault.web;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * Reads fields from a JSON body without trusting their types. Controllers take the body
 * as a JsonNode rather than a typed record so that a wrong type ({"identityClaim": 5})
 * gets the same field-specific 400 message as a missing field, exactly as the Express
 * version answered, instead of a generic "Malformed JSON body."
 */
public final class JsonBody {

    private JsonBody() {
    }

    /** The field's text, or null if the body or field is missing or the value is not a string. */
    public static String text(JsonNode body, String field) {
        JsonNode value = field(body, field);
        return value != null && value.isTextual() ? value.textValue() : null;
    }

    /** The field's node, or null if the body is not an object or the field is absent. */
    public static JsonNode field(JsonNode body, String field) {
        if (body == null || !body.isObject()) {
            return null;
        }
        JsonNode value = body.get(field);
        return value == null || value.isMissingNode() ? null : value;
    }

    /** True if the field was sent at all, even as null (JavaScript's "!== undefined"). */
    public static boolean present(JsonNode body, String field) {
        return body != null && body.isObject() && body.has(field);
    }
}
