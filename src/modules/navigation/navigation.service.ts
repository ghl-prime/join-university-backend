import { AppError } from '@/core/http/app-error.js';
import { revalidateFrontend } from '@/services/revalidate.js';

import { Navigation } from './navigation.model.js';
import type { NavigationInput } from './navigation.schema.js';

const PUBLIC_FIELDS = '-_id -updatedBy -createdAt';

const revalidate = () => {
  revalidateFrontend({ paths: ['/'], tags: ['navigation', 'layout'] });
};

/** All menus keyed by `key`, so the layout can load header + footer in one request. */
const listPublic = async () => {
  const menus = await Navigation.find().select(PUBLIC_FIELDS).lean();
  return Object.fromEntries(menus.map((menu) => [menu.key, menu]));
};

const getPublic = async (key: string) => {
  const menu = await Navigation.findOne({ key }).select(PUBLIC_FIELDS).lean();
  if (!menu) throw AppError.notFound('Menu');
  return menu;
};

const listAdmin = () => Navigation.find().sort({ key: 1 }).lean();

const upsert = async (key: string, input: Omit<NavigationInput, 'key'>, userId: string) => {
  const menu = await Navigation.findOneAndUpdate(
    { key },
    { $set: { ...input, key, updatedBy: userId } },
    { upsert: true, new: true, runValidators: true },
  ).lean();
  revalidate();
  return menu;
};

const remove = async (key: string) => {
  const menu = await Navigation.findOneAndDelete({ key });
  if (!menu) throw AppError.notFound('Menu');
  revalidate();
};

export const navigationService = { listPublic, getPublic, listAdmin, upsert, remove };
