// A file's link key never goes to the server. The browser that uploaded the file remembers it.

import { isValidLinkKey } from './crypto';

const storageName = (assetId: string): string => `vault-link-key:${assetId}`;

/** For browsers that refuse to store anything. */
const inMemory = new Map<string, string>();

/** False if the browser refused to store the key, which is then lost when the page closes. */
export const rememberLinkKey = (assetId: string, linkKey: string): boolean => {
    inMemory.set(assetId, linkKey);
    try {
        window.localStorage.setItem(storageName(assetId), linkKey);
        return true;
    } catch {
        return false;
    }
};

export const recallLinkKey = (assetId: string): string | null => {
    const held = inMemory.get(assetId);
    if (held) return held;
    try {
        const stored = window.localStorage.getItem(storageName(assetId));
        return stored && isValidLinkKey(stored) ? stored : null;
    } catch {
        return null;
    }
};

export const forgetLinkKey = (assetId: string): void => {
    inMemory.delete(assetId);
    try {
        window.localStorage.removeItem(storageName(assetId));
    } catch {
        // Nothing to remove.
    }
};

/** Browsers never send the part after "#" to a server. */
export const shareLinkFor = (ticketId: string, linkKey: string): string =>
    `${window.location.origin}/ticket/${ticketId}#k=${linkKey}`;

export const linkKeyFromText = (text: string): string | null => {
    const trimmed = text.trim();
    const fromLink = trimmed.match(/#k=([A-Za-z0-9_-]{43})$/);
    const candidate = fromLink ? fromLink[1] : trimmed;
    return isValidLinkKey(candidate) ? candidate : null;
};

export const linkKeyFromLocation = (): string | null => linkKeyFromText(window.location.hash);
