import { Router, Request } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';

// We combine all imports into one single statement here to avoid the redeclaration error
import {
    ingestAsset,
    listAssets,
    removeAsset,
    downloadAsset,
    generateAccessTicket,
    downloadViaTicket
} from '../controllers/assetController';

import { enforceActiveSession } from '../middleware/authMiddleware';

const tempDir = path.join(__dirname, '../../temp');
const uploadDir = path.join(__dirname, '../../uploads');

if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir);
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);

const storageEngine = multer.diskStorage({
    destination: (req: Request, file: Express.Multer.File, cb: (error: Error | null, destination: string) => void) => {
        cb(null, tempDir);
    },
    filename: (req: Request, file: Express.Multer.File, cb: (error: Error | null, filename: string) => void) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, 'raw-' + uniqueSuffix + path.extname(file.originalname));
    }
});

const uploadMiddleware = multer({ storage: storageEngine });
const assetRouter: Router = Router();

// === PUBLIC ROUTES ===
// Anyone with the URL can hit these routes to submit the PIN and start the download
assetRouter.post('/download/:id', downloadAsset);
assetRouter.post('/ticket/download/:ticketId', downloadViaTicket);

// === PROTECTED ROUTES ===
// Require a valid JWT session for all routes below this line
assetRouter.use(enforceActiveSession);

// Batch upload route
assetRouter.post('/ingest', uploadMiddleware.array('encrypted_payloads', 10), ingestAsset);

// Fetch user's file list
assetRouter.get('/index', listAssets);

// Delete a specific file
assetRouter.delete('/remove/:id', removeAsset);

// Generate a sharing ticket for a file
assetRouter.post('/ticket/generate', generateAccessTicket);

export default assetRouter;
