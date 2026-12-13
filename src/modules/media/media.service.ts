import type { FilterQuery } from 'mongoose';

import { AppError } from '@/core/http/app-error.js';
import { logger } from '@/core/logger.js';
import { containsRegex, escapeRegex, pageMeta } from '@/core/utils/text.js';
import { type ProcessOptions, processImage, uniqueFilename } from '@/services/image.js';
import { storage } from '@/services/storage/storage.js';

import { Folder, Upload, type UploadRecord } from './media.model.js';

export interface IncomingFile {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

const leafName = (path: string) => path.split('/').pop() ?? path;
const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');
const ancestors = (path: string) => path.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'));

const ensureFolder = async (path: string, userId: string) => {
  if (!path) return;
  for (const p of ancestors(path)) {
    await Folder.updateOne(
      { path: p },
      { $setOnInsert: { path: p, name: leafName(p), parent: parentOf(p), createdBy: userId } },
      { upsert: true },
    );
  }
};

/** Images are compressed/converted; documents are stored untouched. */
const save = async (
  file: IncomingFile,
  userId: string,
  options: ProcessOptions & { folder?: string; alt?: string },
) => {
  const isImage = file.mimetype.startsWith('image/');
  const processed = isImage
    ? await processImage(file, options)
    : {
        buffer: file.buffer,
        filename: uniqueFilename(
          file.originalname.match(/\.[a-z0-9]+$/i)?.[0]?.toLowerCase() ?? '',
          file.originalname,
        ),
        mimetype: file.mimetype,
        size: file.size,
        originalSize: file.size,
        originalMimetype: file.mimetype,
      };
  const stored = await storage.put({
    buffer: processed.buffer,
    filename: processed.filename,
    mimetype: processed.mimetype,
  });
  const folder = options.folder ?? '';
  await ensureFolder(folder, userId);
  const upload = await Upload.create({
    filename: processed.filename,
    originalName: file.originalname,
    url: stored.url,
    mimetype: processed.mimetype,
    size: processed.size,
    ...('width' in processed ? { width: processed.width, height: processed.height } : {}),
    originalSize: processed.originalSize,
    originalMimetype: processed.originalMimetype,
    alt: options.alt ?? '',
    folder,
    storageDriver: storage.name,
    storageKey: stored.key,
    uploadedBy: userId,
  });
  return upload.toJSON();
};

const uploadMany = async (
  files: IncomingFile[],
  userId: string,
  options: ProcessOptions & { folder?: string; alt?: string },
) => {
  if (files.length === 0) throw AppError.badRequest('No files were uploaded');
  const saved = [];
  for (const file of files) saved.push(await save(file, userId, options));
  return saved;
};

const list = async (query: {
  page: number;
  limit: number;
  search?: string;
  type?: string;
  folder?: string;
}) => {
  const filter: FilterQuery<UploadRecord> = {
    ...(query.search
      ? {
          $or: [
            { filename: containsRegex(query.search) },
            { originalName: containsRegex(query.search) },
            { alt: containsRegex(query.search) },
          ],
        }
      : {}),
    ...(query.type ? { mimetype: new RegExp(`^${escapeRegex(query.type)}/`) } : {}),
    ...(query.folder === '__none__' ? { folder: '' } : query.folder ? { folder: query.folder } : {}),
  };
  const [rows, total, bytes, folders, counts] = await Promise.all([
    Upload.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    Upload.countDocuments(filter),
    Upload.aggregate<{ bytes: number }>([{ $group: { _id: null, bytes: { $sum: '$size' } } }]),
    Folder.find().sort({ path: 1 }).lean(),
    Upload.aggregate<{ _id: string; count: number }>([{ $group: { _id: '$folder', count: { $sum: 1 } } }]),
  ]);
  const countByPath = new Map(counts.map((c) => [c._id, c.count]));
  return {
    data: rows.map((row) => row.toJSON()),
    meta: {
      ...pageMeta(query.page, query.limit, total),
      totalBytes: bytes[0]?.bytes ?? 0,
      folders: folders.map((f) => ({
        path: f.path,
        name: f.name,
        parent: f.parent,
        count: countByPath.get(f.path) ?? 0,
      })),
    },
  };
};

const update = async (id: string, input: { alt?: string; folder?: string }, userId: string) => {
  const upload = await Upload.findById(id);
  if (!upload) throw AppError.notFound('File');
  if (input.folder !== undefined) await ensureFolder(input.folder, userId);
  upload.set(input);
  await upload.save();
  return upload.toJSON();
};

const removeStored = async (upload: { storageKey?: string | null; filename: string }) => {
  try {
    await storage.remove(upload.storageKey || upload.filename);
  } catch (error) {
    logger.warn({ err: error, file: upload.filename }, 'Could not delete stored file');
  }
};

const remove = async (id: string) => {
  const upload = await Upload.findByIdAndDelete(id);
  if (!upload) throw AppError.notFound('File');
  await removeStored(upload);
};

const createFolder = async (path: string, userId: string) => {
  await ensureFolder(path, userId);
  return Folder.findOne({ path }).lean();
};

/** Deletes a folder and its sub-folders; files inside are moved to the root unless deleteFiles=true. */
const deleteFolder = async (path: string, deleteFiles: boolean) => {
  const scope = new RegExp(`^${escapeRegex(path)}(/|$)`);
  const files = await Upload.find({ folder: scope });
  if (deleteFiles) {
    for (const file of files) await removeStored(file);
    await Upload.deleteMany({ folder: scope });
  } else {
    await Upload.updateMany({ folder: scope }, { $set: { folder: '' } });
  }
  const { deletedCount } = await Folder.deleteMany({ path: scope });
  return { foldersDeleted: deletedCount, files: files.length, filesDeleted: deleteFiles };
};

export const mediaService = { save, uploadMany, list, update, remove, createFolder, deleteFolder };
