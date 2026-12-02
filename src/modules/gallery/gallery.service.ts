import { AppError } from '@/core/http/app-error.js';
import { revalidateFrontend } from '@/services/revalidate.js';
import { publicUrl, storedUrl } from '@/services/storage/storage.js';
import { type IncomingFile, mediaService } from '@/modules/media/media.service.js';

import { GalleryItem } from './gallery.model.js';
import type { GalleryInput } from './gallery.schema.js';

const revalidate = () => {
  revalidateFrontend({ paths: ['/'], tags: ['gallery'] });
};

/** Items keep host-relative `/uploads/...` paths; responses expand them with `PUBLIC_API_URL` (like media). */
const withUrls = <T extends { src: string; poster?: string | null }>(item: T): T => ({
  ...item,
  src: publicUrl(item.src),
  ...(item.poster ? { poster: publicUrl(item.poster) } : {}),
});

const listPublic = async (album?: string) =>
  (
    await GalleryItem.find({ isPublished: true, ...(album ? { album } : {}) })
      .select('-key -upload -isPublished -createdAt')
      .sort({ album: 1, order: 1, _id: 1 })
      .lean()
  ).map(withUrls);

const listAdmin = async (album?: string) =>
  (
    await GalleryItem.find(album ? { album } : {})
      .sort({ album: 1, order: 1, _id: 1 })
      .lean()
  ).map(withUrls);

const nextOrder = async (album: string) => {
  const last = await GalleryItem.findOne({ album }).sort({ order: -1 }).select('order').lean();
  return (last?.order ?? 0) + 1;
};

const create = async (input: GalleryInput) => {
  const item = await GalleryItem.create({ ...input, order: input.order ?? (await nextOrder(input.album)) });
  revalidate();
  return withUrls(item.toObject());
};

/** Uploads photos into the media library (folder `gallery/<album>`) and appends them to the album. */
const uploadPhotos = async (
  files: IncomingFile[],
  album: string,
  alt: string | undefined,
  userId: string,
) => {
  const uploads = await mediaService.uploadMany(files, userId, { folder: `gallery/${album}`, alt });
  let order = await nextOrder(album);
  const items = [];
  for (const upload of uploads) {
    const item = await GalleryItem.create({
      album,
      type: 'photo',
      upload: upload._id,
      src: storedUrl(upload.url),
      alt: alt ?? '',
      width: upload.width,
      height: upload.height,
      order: order++,
    });
    items.push(withUrls(item.toObject()));
  }
  revalidate();
  return items;
};

const update = async (id: string, input: Partial<GalleryInput>) => {
  const item = await GalleryItem.findByIdAndUpdate(
    id,
    { $set: input },
    { new: true, runValidators: true },
  ).lean();
  if (!item) throw AppError.notFound('Gallery item');
  revalidate();
  return withUrls(item);
};

/** Sets `order` to the position in `ids`. */
const reorder = async (ids: string[]) => {
  await GalleryItem.bulkWrite(
    ids.map((id, index) => ({ updateOne: { filter: { _id: id }, update: { $set: { order: index + 1 } } } })),
  );
  revalidate();
  return { reordered: ids.length };
};

const remove = async (id: string) => {
  const item = await GalleryItem.findByIdAndDelete(id);
  if (!item) throw AppError.notFound('Gallery item');
  revalidate();
};

export const galleryService = { listPublic, listAdmin, create, uploadPhotos, update, reorder, remove };
