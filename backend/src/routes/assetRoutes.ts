import { Router } from 'express';
import { enforceActiveSession } from '../middleware/authMiddleware';
import {
    generatePresignedUrl,
    presignUploadParts,
    cancelAssetUpload,
    confirmAssetUpload,
    listAssets,
    removeAsset,
    generateAccessTicket,
    ticketParameters,
    downloadViaTicket,
    downloadAsset
} from '../controllers/assetController';

const vaultRouter = Router();

vaultRouter.get('/presigned-url', enforceActiveSession, generatePresignedUrl);
vaultRouter.post('/upload-parts', enforceActiveSession, presignUploadParts);
vaultRouter.post('/confirm-upload', enforceActiveSession, confirmAssetUpload);
vaultRouter.post('/cancel-upload', enforceActiveSession, cancelAssetUpload);
vaultRouter.get('/index', enforceActiveSession, listAssets);
vaultRouter.delete('/:id', enforceActiveSession, removeAsset);

vaultRouter.post('/download/:id', enforceActiveSession, downloadAsset);
vaultRouter.post('/ticket', enforceActiveSession, generateAccessTicket);
vaultRouter.get('/ticket/:ticketId', ticketParameters);
vaultRouter.post('/ticket/download/:ticketId', downloadViaTicket);

export default vaultRouter;
