import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../../utils/app-error.js';

export type VerifiedImageMimeType = 'image/png' | 'image/jpeg' | 'image/webp';

export interface ValidatedScreenshotUpload {
  readonly buffer: Buffer;
  readonly mimeType: VerifiedImageMimeType;
  readonly extension: 'png' | 'jpg' | 'webp';
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly sanitizedOriginalName: string;
}

export interface StoredScreenshotInfo {
  readonly storageKey: string;
  readonly originalFileName: string;
  readonly mimeType: VerifiedImageMimeType;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface ScreenshotStorageAdapter {
  saveScreenshot(validated: ValidatedScreenshotUpload): Promise<StoredScreenshotInfo>;
  readScreenshot(storageKey: string): Promise<Buffer>;
  deleteScreenshot(storageKey: string): Promise<void>;
}

const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
const SAFE_KEY_PATTERN = /^[a-f0-9-]{20,64}\.(png|jpg|webp)$/i;

export function detectImageSignature(
  buffer: Buffer,
): { readonly mimeType: VerifiedImageMimeType; readonly extension: 'png' | 'jpg' | 'webp' } | null {
  if (buffer.length < 12) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mimeType: 'image/png', extension: 'png' };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: 'jpg' };
  }

  // WebP: RIFF .... WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mimeType: 'image/webp', extension: 'webp' };
  }

  return null;
}

function sanitizeOriginalFilename(rawName: string | undefined): string {
  const base = path.basename(rawName ?? 'payment-screenshot').replace(/[^a-zA-Z0-9._-]/g, '_');
  return base.slice(0, 120) || 'payment-screenshot';
}

export function validateUploadedScreenshotFile(
  file: { buffer?: Buffer; originalname?: string; size?: number } | undefined,
  maxBytes = MAX_SCREENSHOT_BYTES,
): ValidatedScreenshotUpload {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    throw new AppError(
      'Payment screenshot image file is required.',
      400,
      'SCREENSHOT_REQUIRED',
    );
  }

  if (file.buffer.length > maxBytes) {
    throw new AppError(
      `Payment screenshot must not exceed ${Math.round(maxBytes / (1024 * 1024))} MB.`,
      400,
      'SCREENSHOT_TOO_LARGE',
    );
  }

  const detected = detectImageSignature(file.buffer);
  if (!detected) {
    throw new AppError(
      'Payment screenshot must be a valid PNG, JPEG, or WebP image file.',
      400,
      'INVALID_SCREENSHOT_TYPE',
    );
  }

  const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');

  return {
    buffer: file.buffer,
    mimeType: detected.mimeType,
    extension: detected.extension,
    sizeBytes: file.buffer.length,
    sha256,
    sanitizedOriginalName: sanitizeOriginalFilename(file.originalname),
  };
}

export function createLocalPrivateScreenshotStorage(baseDir: string): ScreenshotStorageAdapter {
  const resolvedBaseDir = path.resolve(baseDir);

  function resolveSafePath(storageKey: string): string {
    if (!SAFE_KEY_PATTERN.test(storageKey)) {
      throw new AppError('Invalid screenshot storage key', 400, 'INVALID_STORAGE_KEY');
    }
    const targetPath = path.resolve(resolvedBaseDir, storageKey);
    const relative = path.relative(resolvedBaseDir, targetPath);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new AppError('Access to screenshot path is forbidden', 403, 'FORBIDDEN_PATH');
    }
    return targetPath;
  }

  return {
    async saveScreenshot(validated) {
      await fs.mkdir(resolvedBaseDir, { recursive: true });
      const storageKey = `${crypto.randomUUID()}.${validated.extension}`;
      const targetPath = resolveSafePath(storageKey);
      await fs.writeFile(targetPath, validated.buffer, { flag: 'wx' });

      return {
        storageKey,
        originalFileName: validated.sanitizedOriginalName,
        mimeType: validated.mimeType,
        sizeBytes: validated.sizeBytes,
        sha256: validated.sha256,
      };
    },

    async readScreenshot(storageKey) {
      const targetPath = resolveSafePath(storageKey);
      try {
        return await fs.readFile(targetPath);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException | undefined)?.code;
        if (code === 'ENOENT') {
          throw new AppError('Payment screenshot file could not be found', 404, 'SCREENSHOT_NOT_FOUND');
        }
        throw error;
      }
    },

    async deleteScreenshot(storageKey) {
      const targetPath = resolveSafePath(storageKey);
      await fs.unlink(targetPath).catch(() => undefined);
    },
  };
}
