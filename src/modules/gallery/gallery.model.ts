import { type InferSchemaType, Schema, model } from 'mongoose';

const galleryItemSchema = new Schema(
  {
    album: { type: String, required: true, trim: true, index: true },
    type: { type: String, enum: ['photo', 'video'], default: 'photo' },
    upload: { type: Schema.Types.ObjectId, ref: 'Upload' },
    src: { type: String, required: true, trim: true },
    poster: { type: String, trim: true, default: '' },
    youtubeId: { type: String, trim: true },
    title: { type: String, trim: true },
    caption: { type: String, trim: true },
    alt: { type: String, trim: true, default: '' },
    width: Number,
    height: Number,
    order: { type: Number, default: 0, index: true },
    isPublished: { type: Boolean, default: true },
    /** Stable id for idempotent seeding. */
    key: { type: String, unique: true, sparse: true },
  },
  { timestamps: true, versionKey: false },
);

export type GalleryItemRecord = InferSchemaType<typeof galleryItemSchema>;
/** Model name kept as `GalleryItem` (collection `galleryitems`), as in the source backend. */
export const GalleryItem = model('GalleryItem', galleryItemSchema);
