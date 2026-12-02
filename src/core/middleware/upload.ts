import path from 'node:path';

import type { RequestHandler } from 'express';
import multer from 'multer';

import { FORM_ATTACHMENT_TYPES, type FormAttachmentExtension, env } from '@/config/env.js';
import { AppError } from '@/core/http/app-error.js';

/**
 * Images are held in memory so they can be compressed before anything is written (same as the source). The size
 * limit applies to the original upload.
 */
const IMAGE_TYPES = /^image\/(jpeg|png|webp|gif|avif|svg\+xml|heic|heif|tiff)$/;

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.UPLOAD_MAX_FILE_SIZE_MB * 1024 * 1024, files: env.UPLOAD_MAX_BATCH },
  fileFilter: (_req, file, callback) => {
    if (IMAGE_TYPES.test(file.mimetype)) callback(null, true);
    else callback(new AppError(415, 'Only image files can be uploaded'));
  },
});

/** Files attached by the admin (PDF brochures etc.) alongside images in the media library. */
const DOCUMENT_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

export const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.UPLOAD_MAX_FILE_SIZE_MB * 1024 * 1024, files: env.UPLOAD_MAX_BATCH },
  fileFilter: (_req, file, callback) => {
    if (IMAGE_TYPES.test(file.mimetype) || DOCUMENT_TYPES.has(file.mimetype)) callback(null, true);
    else callback(new AppError(415, 'Upload an image, PDF or Word document'));
  },
});

/**
 * One optional file on the public forms (POST /forms, /career-enquiries), field `attachment`. Same behaviour as the
 * source backend's form-file upload: memory storage, one file, FORM_UPLOAD_MAX_FILE_SIZE_MB (default 4 — keeps the
 * request under typical proxy limits), PDF / Word / image allow-list from FORM_UPLOAD_ALLOWED_TYPES. Extension and MIME
 * type must both match. JSON requests pass straight through (multer only handles multipart/form-data); text fields of a
 * multipart request land in `req.body` as strings for the route's zod schema.
 */
export const FORM_ATTACHMENT_FIELD = 'attachment';

const formMaxBytes = env.FORM_UPLOAD_MAX_FILE_SIZE_MB * 1024 * 1024;
const formAllowedExtensions: readonly FormAttachmentExtension[] = env.FORM_UPLOAD_ALLOWED_TYPES;
const formAllowedLabel = formAllowedExtensions.map((ext) => ext.toUpperCase()).join(', ');
const formUploadDetails = {
  field: FORM_ATTACHMENT_FIELD,
  maxSizeMb: env.FORM_UPLOAD_MAX_FILE_SIZE_MB,
  allowedTypes: formAllowedExtensions,
};

/** Lowercase extension without the dot, if it is on the allow-list. */
export const formAttachmentExtension = (originalname: string): FormAttachmentExtension | undefined => {
  const ext = path.extname(originalname).toLowerCase().slice(1);
  return (formAllowedExtensions as readonly string[]).includes(ext)
    ? (ext as FormAttachmentExtension)
    : undefined;
};

const formFileMulter = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: formMaxBytes, files: 1, fields: 500, fieldSize: 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    // A file input left empty still sends a part with no filename: skip it.
    if (!file.originalname) {
      callback(null, false);
      return;
    }
    const ext = formAttachmentExtension(file.originalname);
    const mimetypes: readonly string[] | undefined = ext ? FORM_ATTACHMENT_TYPES[ext] : undefined;
    if (mimetypes?.includes(file.mimetype.toLowerCase())) {
      callback(null, true);
      return;
    }
    callback(
      new AppError(400, `Attach a file of one of these types: ${formAllowedLabel}`, {
        code: 'UNSUPPORTED_FILE_TYPE',
        details: formUploadDetails,
      }),
    );
  },
}).single(FORM_ATTACHMENT_FIELD);

const formUploadError = (error: unknown): unknown => {
  if (!(error instanceof multer.MulterError)) return error;
  switch (error.code) {
    case 'LIMIT_FILE_SIZE':
      return new AppError(413, `The attachment must be ${env.FORM_UPLOAD_MAX_FILE_SIZE_MB} MB or smaller`, {
        details: formUploadDetails,
      });
    case 'LIMIT_FILE_COUNT':
      return AppError.badRequest('Attach one file only', formUploadDetails);
    case 'LIMIT_UNEXPECTED_FILE':
      return AppError.badRequest(`Send the file in the "${FORM_ATTACHMENT_FIELD}" field (one file only)`, {
        ...formUploadDetails,
        received: error.field,
      });
    default:
      return AppError.badRequest(error.message);
  }
};

export const formAttachmentUpload: RequestHandler = (req, res, next) => {
  formFileMulter(req, res, (error: unknown) => {
    if (error) {
      next(formUploadError(error));
      return;
    }
    // A zero-byte file counts as no attachment.
    if (req.file?.size === 0) req.file = undefined;
    next();
  });
};
