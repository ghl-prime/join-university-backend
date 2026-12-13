import { AppError } from '@/core/http/app-error.js';
import { revalidateFrontend } from '@/services/revalidate.js';

import { SiteSettings } from './settings.model.js';
import type { SiteSettingsInput } from './settings.schema.js';

const KEY = 'site';
const PUBLIC_FIELDS = '-_id -key -updatedBy -createdAt';

const revalidate = () => {
  revalidateFrontend({ paths: ['/'], tags: ['settings', 'layout'] });
};

const get = async (forAdmin = false) => {
  const settings = await SiteSettings.findOne({ key: KEY })
    .select(forAdmin ? '' : PUBLIC_FIELDS)
    .lean({ flattenMaps: true });
  if (!settings) throw AppError.notFound('Site settings');
  return settings;
};

/** Full replace (PUT). */
const replace = async (input: SiteSettingsInput, userId: string) => {
  const settings = await SiteSettings.findOneAndReplace(
    { key: KEY },
    { ...input, key: KEY, updatedBy: userId },
    { upsert: true, new: true, runValidators: true },
  ).lean({ flattenMaps: true });
  revalidate();
  return settings;
};

/** Partial update (PATCH). */
const patch = async (input: Partial<SiteSettingsInput>, userId: string) => {
  const settings = await SiteSettings.findOneAndUpdate(
    { key: KEY },
    { $set: { ...input, updatedBy: userId } },
    { new: true, runValidators: true },
  ).lean({ flattenMaps: true });
  if (!settings) throw AppError.notFound('Site settings');
  revalidate();
  return settings;
};

export const settingsService = { get, replace, patch };
