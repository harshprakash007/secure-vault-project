import { Router } from 'express';
import { enforceActiveSession } from '../middleware/authMiddleware';
import {
    generatePresignedUrl,
    confirmUpload,
    listAssets,
    removeAsset,
    generateAccessTicket,
    downloadViaTicket,
    downloadAsset
} from '../controllers/assetController';

const vaultRouter = Router();

// --- Core Asset Management (Requires active session) ---
vaultRouter.get('/presigned-url', enforceActiveSession, generatePresignedUrl);
vaultRouter.post('/confirm-upload', enforceActiveSession, confirmUpload);
vaultRouter.get('/index', enforceActiveSession, listAssets);
vaultRouter.delete('/:id', enforceActiveSession, removeAsset);

// --- Secure Asset Retrieval ---
// 1. Owner downloads via session
vaultRouter.post('/download/:id', enforceActiveSession, downloadAsset);
// 2. Ticket generation
vaultRouter.post('/ticket', enforceActiveSession, generateAccessTicket);
// 3. Public download via ticket
vaultRouter.post('/ticket/download/:ticketId', downloadViaTicket);

export default vaultRouter;
