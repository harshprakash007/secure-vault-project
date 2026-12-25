export const isNonEmptyString = (value: unknown, maxLength = 1024): value is string =>
    typeof value === 'string' && value.length > 0 && value.length <= maxLength
    && !value.includes('\0'); // the database cannot store a NUL character

// Stricter than the standard: < > , ; and quotes let one text name several mailboxes.
const EMAIL_PATTERN = /^[^\s@<>,;:"()[\]\\\u0000-\u001f\u007f]+@[^\s@<>,;:"()[\]\\\u0000-\u001f\u007f]+\.[^\s@<>,;:"()[\]\\\u0000-\u001f\u007f]+$/;

export const isValidEmail = (value: unknown): value is string =>
    isNonEmptyString(value, 254) && EMAIL_PATTERN.test(value);

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export const passwordProblem = (value: unknown): string | null => {
    if (typeof value !== 'string') {
        return 'Password is required.';
    }
    if (value.length < PASSWORD_MIN_LENGTH) {
        return `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
    }
    if (value.length > PASSWORD_MAX_LENGTH) {
        return `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`;
    }
    if (!/[A-Z]/.test(value) || !/[a-z]/.test(value) || !/[0-9]/.test(value)) {
        return 'Password must include uppercase, lowercase, and a number.';
    }
    return null;
};

export const isHex = (value: unknown, length: number): value is string =>
    typeof value === 'string' && value.length === length && /^[0-9a-fA-F]+$/.test(value);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: unknown): value is string =>
    typeof value === 'string' && UUID_PATTERN.test(value);

export const isHexBetween = (value: unknown, minLength: number, maxLength: number): value is string =>
    typeof value === 'string' && value.length >= minLength && value.length <= maxLength
    && value.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(value);
