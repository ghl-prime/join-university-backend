import { randomUUID } from 'node:crypto';

import { AppError } from '@/core/http/app-error.js';
import { revalidateFrontend } from '@/services/revalidate.js';

import { SiteSettings } from './settings.model.js';
import type { CustomCodeSnippetInput, SiteSettingsInput } from './settings.schema.js';

const KEY = 'site';
/** Custom code has its own public endpoint that serves only the enabled snippets. */
const PUBLIC_FIELDS = '-_id -key -updatedBy -createdAt -customCode';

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

/** Full replace (PUT). Custom code is edited on its own endpoint, so it is carried over. */
const replace = async (input: SiteSettingsInput, userId: string) => {
  const current = await SiteSettings.findOne({ key: KEY }).select('customCode').lean();
  const settings = await SiteSettings.findOneAndReplace(
    { key: KEY },
    { ...input, customCode: current?.customCode ?? [], key: KEY, updatedBy: userId },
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

/* ───────── Custom code ───────── */

export interface CustomCodeSnippet {
  id: string;
  name: string;
  placement: 'head' | 'body-start' | 'body-end';
  code: string;
  enabled: boolean;
}

type StoredSnippet = Omit<CustomCodeSnippet, 'enabled'> & { enabled?: boolean | null };

const toSnippets = (list: StoredSnippet[] | null | undefined): CustomCodeSnippet[] =>
  (list ?? []).map(({ id, name, placement, code, enabled }) => ({
    id,
    name,
    placement,
    code,
    enabled: enabled ?? true,
  }));

/** Every snippet, enabled or not (admin). */
const getCustomCode = async (): Promise<CustomCodeSnippet[]> => {
  const settings = await SiteSettings.findOne({ key: KEY }).select('customCode').lean();
  return toSnippets(settings?.customCode);
};

/** Only what the public website renders: placement and code of the enabled snippets. */
const getPublicCustomCode = async (): Promise<Pick<CustomCodeSnippet, 'placement' | 'code'>[]> =>
  (await getCustomCode()).filter((s) => s.enabled).map(({ placement, code }) => ({ placement, code }));

/** Replaces the whole list (add, edit, delete and reorder in one save). */
const replaceCustomCode = async (
  input: CustomCodeSnippetInput[],
  userId: string,
): Promise<CustomCodeSnippet[]> => {
  const customCode = input.map((s) => ({
    id: s.id || randomUUID(),
    name: s.name,
    placement: s.placement,
    code: s.code,
    enabled: s.enabled,
  }));
  const settings = await SiteSettings.findOneAndUpdate(
    { key: KEY },
    { $set: { customCode, updatedBy: userId } },
    { new: true, runValidators: true },
  )
    .select('customCode')
    .lean();
  if (!settings) throw AppError.notFound('Site settings');
  // The website's custom-code read is tagged `custom-code` (frontend src/lib/api/custom-code.ts).
  revalidateFrontend({ paths: ['/'], tags: ['custom-code'] });
  return toSnippets(settings.customCode);
};

export const settingsService = { get, replace, patch, getCustomCode, getPublicCustomCode, replaceCustomCode };
