import { randomBytes } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { env } from '@/config/env.js';

/**
 * Pluggable file storage. Only the local-disk driver ships today; an S3 / Cloudinary / GoHighLevel driver only has to
 * implement `StorageDriver` and be returned from `createStorage()` for its STORAGE_DRIVER value. Records keep the
 * driver name and its key, so files stored by different drivers can coexist.
 */
export interface StoredObject {
  /** Driver-specific id used to delete the object later. */
  key: string;
  /** Host-relative (`/uploads/...`) for local files, absolute for CDN-backed drivers. */
  url: string;
}

export interface StorageDriver {
  readonly name: 'local';
  /**
   * `dir` (optional) is a sub-directory such as `forms` (lowercase letters, digits, `-`, `_`, nested with `/`). Without
   * it the file is written flat, as media uploads are.
   */
  put(input: { buffer: Buffer; filename: string; mimetype: string; dir?: string }): Promise<StoredObject>;
  /** `key` as returned by put(): `name.ext` or `dir/name.ext`. */
  remove(key: string): Promise<void>;
}

export const uploadRoot = path.resolve(process.cwd(), env.UPLOAD_DIR);

const SAFE_DIR = /^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/;
const SAFE_SEGMENT = /^[\w-][\w.-]{0,199}$/;

/** Validated `[dir/]name` key with POSIX separators; throws on anything that could leave UPLOAD_DIR. */
const safeKey = (filename: string, dir?: string): string => {
  if (dir !== undefined && dir !== '' && !SAFE_DIR.test(dir))
    throw new Error(`Invalid storage directory "${dir}"`);
  const name = path.basename(filename);
  if (!SAFE_SEGMENT.test(name) || name.includes('..'))
    throw new Error(`Invalid storage filename "${filename}"`);
  return dir ? `${dir}/${name}` : name;
};

/** Absolute path for a stored key, guaranteed to stay inside UPLOAD_DIR. */
const resolveKey = (key: string): string => {
  const parts = key.split(/[\\/]+/).filter(Boolean);
  if (!parts.length || parts.some((part) => !SAFE_SEGMENT.test(part) || part.includes('..'))) {
    throw new Error(`Invalid storage key "${key}"`);
  }
  const target = path.resolve(uploadRoot, ...parts);
  if (!target.startsWith(uploadRoot + path.sep)) throw new Error(`Invalid storage key "${key}"`);
  return target;
};

/**
 * Unguessable generated name: `<timestamp>-<random hex>.<ext>`. The extension is reduced to lowercase letters/digits
 * (max 8), so nothing from the visitor's original filename reaches the disk.
 */
export const generatedFilename = (extension: string): string => {
  const ext = extension
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);
  return `${Date.now()}-${randomBytes(12).toString('hex')}${ext ? `.${ext}` : ''}`;
};

/**
 * Media files are written flat into UPLOAD_DIR with generated names (folders are metadata only, as in the source);
 * form attachments go to a sub-directory (`dir: 'forms'` → UPLOAD_DIR/forms/<name>, URL /uploads/forms/<name>).
 */
const localDriver = (): StorageDriver => ({
  name: 'local',
  async put({ buffer, filename, dir }) {
    const key = safeKey(filename, dir);
    const target = resolveKey(key);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, buffer, { flag: 'wx' });
    return { key, url: `/uploads/${key}` };
  },
  async remove(key) {
    await rm(resolveKey(key), { force: true });
  },
});

const createStorage = (): StorageDriver => {
  switch (env.STORAGE_DRIVER) {
    case 'local':
      return localDriver();
  }
};

export const storage = createStorage();

/**
 * Stored URLs are host-relative so one record works locally and in production; this prefixes PUBLIC_API_URL for
 * `/uploads/...` paths. Absolute URLs and the frontend's own `/images/...` paths are returned unchanged.
 */
export const publicUrl = (stored: string): string => {
  if (!stored || /^https?:\/\//i.test(stored) || !stored.startsWith('/uploads/')) return stored;
  return `${env.PUBLIC_API_URL ?? ''}${stored}`;
};

/** Inverse of `publicUrl`: drops the `PUBLIC_API_URL` prefix again so records keep host-relative `/uploads/...`. */
export const storedUrl = (url: string): string => {
  const prefix = env.PUBLIC_API_URL ?? '';
  return prefix && url.startsWith(`${prefix}/uploads/`) ? url.slice(prefix.length) : url;
};
