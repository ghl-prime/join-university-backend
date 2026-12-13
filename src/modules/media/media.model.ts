import { type InferSchemaType, Schema, model } from 'mongoose';

import { publicUrl } from '@/services/storage/storage.js';

/**
 * Media library. Same collections and fields as the source backend (`uploads`, `folders`): url stored host-relative
 * for local files and expanded with PUBLIC_API_URL on output; storageDriver + storageKey say where the bytes live.
 */
const uploadSchema = new Schema(
  {
    filename: { type: String, required: true },
    originalName: { type: String, trim: true },
    url: { type: String, required: true, get: publicUrl },
    mimetype: { type: String, required: true },
    size: { type: Number, required: true },
    width: Number,
    height: Number,
    originalSize: Number,
    originalMimetype: String,
    alt: { type: String, trim: true, default: '' },
    folder: { type: String, trim: true, default: '', index: true },
    storageDriver: { type: String, default: 'local' },
    storageKey: { type: String, default: '' },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, versionKey: false, toJSON: { getters: true }, toObject: { getters: true } },
);
uploadSchema.index({ createdAt: -1 });

export type UploadRecord = InferSchemaType<typeof uploadSchema>;
export const Upload = model('Upload', uploadSchema);

const folderSchema = new Schema(
  {
    path: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    parent: { type: String, default: '', index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, versionKey: false },
);

export const Folder = model('Folder', folderSchema);
