import { randomBytes } from 'node:crypto';
import path from 'node:path';

import sharp from 'sharp';

import { env } from '@/config/env.js';
import { logger } from '@/core/logger.js';

/**
 * Compress uploads and convert them (WebP by default) before storage — same behaviour as the source backend.
 * SVG and GIF pass through untouched; a file sharp cannot read is stored as-is rather than failing the upload.
 */
export const OUTPUT_FORMATS = ['webp', 'jpeg', 'png', 'avif', 'original'] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

export interface ProcessOptions {
  format?: OutputFormat;
  quality?: number;
  maxDimension?: number;
}

export interface ProcessedImage {
  buffer: Buffer;
  filename: string;
  mimetype: string;
  size: number;
  originalSize: number;
  originalMimetype: string;
  width?: number;
  height?: number;
  converted: boolean;
}

const PASS_THROUGH = new Set(['image/svg+xml', 'image/gif']);
const ENCODINGS = {
  webp: { extension: '.webp', mimetype: 'image/webp' },
  jpeg: { extension: '.jpg', mimetype: 'image/jpeg' },
  png: { extension: '.png', mimetype: 'image/png' },
  avif: { extension: '.avif', mimetype: 'image/avif' },
} as const;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

export const uniqueFilename = (extension: string, base = 'file'): string => {
  const stem = base
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${stem || 'file'}-${Date.now()}-${randomBytes(4).toString('hex')}${extension}`;
};

const dimensionsOf = async (buffer: Buffer) => {
  try {
    const { width, height } = await sharp(buffer).metadata();
    return { width, height };
  } catch {
    return {};
  }
};

export const processImage = async (
  file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
  options: ProcessOptions = {},
): Promise<ProcessedImage> => {
  const extension = path.extname(file.originalname).toLowerCase() || '.bin';
  const format = options.format ?? 'webp';
  const quality = clamp(Math.round(options.quality ?? env.IMAGE_WEBP_QUALITY), 1, 100);
  const maxDimension = options.maxDimension
    ? clamp(Math.round(options.maxDimension), 200, 4000)
    : env.IMAGE_MAX_DIMENSION;
  const original = {
    buffer: file.buffer,
    mimetype: file.mimetype,
    size: file.size,
    originalSize: file.size,
    originalMimetype: file.mimetype,
    converted: false,
  };

  if (format === 'original' || PASS_THROUGH.has(file.mimetype)) {
    return {
      ...original,
      ...(await dimensionsOf(file.buffer)),
      filename: uniqueFilename(extension, file.originalname),
    };
  }

  const encoding = ENCODINGS[format];
  try {
    const pipeline = sharp(file.buffer)
      .rotate()
      .resize({ width: maxDimension, height: maxDimension, fit: 'inside', withoutEnlargement: true });
    if (format === 'jpeg') pipeline.jpeg({ quality, mozjpeg: true });
    else if (format === 'png') pipeline.png({ compressionLevel: 9 });
    else if (format === 'avif') pipeline.avif({ quality });
    else pipeline.webp({ quality });

    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
    return {
      buffer: data,
      filename: uniqueFilename(encoding.extension, file.originalname),
      mimetype: encoding.mimetype,
      size: data.length,
      originalSize: file.size,
      originalMimetype: file.mimetype,
      width: info.width,
      height: info.height,
      converted: true,
    };
  } catch (error) {
    logger.warn({ err: error, file: file.originalname }, 'Image processing failed; storing the original');
    return {
      ...original,
      ...(await dimensionsOf(file.buffer)),
      filename: uniqueFilename(extension, file.originalname),
    };
  }
};
