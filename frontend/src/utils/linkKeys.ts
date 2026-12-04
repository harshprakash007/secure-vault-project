// src/utils/linkKeys.ts
//
// Each file has a random "link key" that never goes to the server. This
// browser remembers the keys of the files it uploaded, so the owner can see
// file names, download and create share links without typing the key.
// On another device the owner pastes the key (it is the part of a share link after "#k=").

import { isValidLinkKey } from './crypto';

const storageName = (assetId: string): string => `vault-link-key:${assetId}`;

export const rememberLinkKey = (assetId: string, linkKey: string): void => {
    try {
        window.localStorage.setItem(storageName(assetId), linkKey);
    } catch {
        // Private browsing can refuse storage. The key was still shown in the share link.
    }
};

export const recallLinkKey = (assetId: string): string | null => {
    try {
        const stored = window.localStorage.getItem(storageName(assetId));
        return stored && isValidLinkKey(stored) ? stored : null;
    } catch {
        return null;
    }
};

export const forgetLinkKey = (assetId: string): void => {
    try {
        window.localStorage.removeItem(storageName(assetId));
    } catch {
        // Nothing to remove.
    }
};

/** Builds the link a recipient opens. The key sits after "#", which browsers never send to a server. */
export const shareLinkFor = (ticketId: string, linkKey: string): string =>
    `${window.location.origin}/ticket/${ticketId}#k=${linkKey}`;

/** Reads a link key out of pasted text: a bare key, or a whole share link. */
export const linkKeyFromText = (text: string): string | null => {
    const trimmed = text.trim();
    const fromLink = trimmed.match(/#k=([A-Za-z0-9_-]{43})$/);
    const candidate = fromLink ? fromLink[1] : trimmed;
    return isValidLinkKey(candidate) ? candidate : null;
};

/** The link key in the current page address, if there is one. */
export const linkKeyFromLocation = (): string | null => linkKeyFromText(window.location.hash);
