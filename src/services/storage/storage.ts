import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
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

/** Runs one `sftp` batch (commands on stdin) against UPLOAD_SFTP_TARGET; rejects with sftp's own message on failure. */
const runSftp = (target: string, keyPath: string, commands: string[]): Promise<void> =>
  new Promise((resolve, reject) => {
    const args = ['-b', '-', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=20'];
    if (keyPath) args.push('-i', keyPath, '-o', 'IdentitiesOnly=yes');
    const child = spawn('sftp', [...args, target], { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    let stderr = '';
    const timer = setTimeout(() => child.kill(), 120_000);
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`sftp could not start (is OpenSSH installed?): ${err.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`sftp upload to ${target} failed (exit ${code}): ${stderr.trim().split('\n').slice(-3).join(' | ')}`));
    });
    child.stdin.end(`${commands.join('\n')}\n`);
  });

/**
 * Same keys and URLs as the local driver (it reports itself as `local`), but the bytes go to the server's UPLOAD_DIR
 * over SFTP. Used when a developer machine runs against the live database, so uploads made locally work on the site
 * and the server can later delete them like any other local file.
 */
const sftpDriver = (target: string, keyPath: string): StorageDriver => ({
  name: 'local',
  async put({ buffer, filename, dir }) {
    const key = safeKey(filename, dir);
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'ju-upload-'));
    const tmpFile = path.join(tmpDir, path.basename(key));
    try {
      await writeFile(tmpFile, buffer);
      const mkdirs = dir ? dir.split('/').map((_, i, parts) => `-mkdir "${parts.slice(0, i + 1).join('/')}"`) : [];
      await runSftp(target, keyPath, [...mkdirs, `put "${tmpFile.replaceAll('\\', '/')}" "${key}"`]);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
    return { key, url: `/uploads/${key}` };
  },
  async remove(key) {
    const parts = key.split(/[\\/]+/).filter(Boolean);
    if (!parts.length || parts.some((part) => !SAFE_SEGMENT.test(part) || part.includes('..'))) {
      throw new Error(`Invalid storage key "${key}"`);
    }
    await runSftp(target, keyPath, [`-rm "${parts.join('/')}"`]);
  },
});

const createStorage = (): StorageDriver => {
  switch (env.STORAGE_DRIVER) {
    case 'local':
      if (env.UPLOAD_SFTP_TARGET) {
        const keyPath = (env.UPLOAD_SFTP_KEY ?? '').replace(/^~(?=$|[\\/])/, os.homedir());
        return sftpDriver(env.UPLOAD_SFTP_TARGET, keyPath);
      }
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
