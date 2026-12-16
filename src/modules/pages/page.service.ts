import { AppError } from '@/core/http/app-error.js';
import { revalidateFrontend } from '@/services/revalidate.js';

import { Page } from './page.model.js';
import type { PageInput } from './page.schema.js';

const revalidate = (slug: string, path?: string | null) => {
  revalidateFrontend({
    paths: path && path.startsWith('/') && !path.includes('[') ? [path] : [],
    tags: [`page:${slug}`, ...(slug === 'shared' ? ['layout'] : [])],
  });
};

const getPublic = async (slug: string) => {
  const page = await Page.findOne({ slug, status: 'published' })
    // createdAt / updatedAt: the website stamps them on the page's structured data (datePublished / dateModified).
    .select('slug title path sections createdAt updatedAt')
    .lean();
  if (!page) throw AppError.notFound('Page');
  return page;
};

const listAdmin = () =>
  Page.find().select('slug title path status updatedAt updatedBy').sort({ slug: 1 }).lean();

const getAdmin = async (slug: string) => {
  const page = await Page.findOne({ slug }).lean();
  if (!page) throw AppError.notFound('Page');
  return page;
};

/** Creates or replaces a page. */
const upsert = async (slug: string, input: Omit<PageInput, 'slug'>, userId: string) => {
  const page = await Page.findOneAndUpdate(
    { slug },
    { $set: { ...input, slug, updatedBy: userId } },
    { upsert: true, new: true, runValidators: true },
  ).lean();
  revalidate(slug, page.path);
  return page;
};

/** Replaces one section (e.g. only `homeAbout`) without resending the whole page. */
const setSection = async (slug: string, key: string, value: unknown, userId: string) => {
  const page = await Page.findOneAndUpdate(
    { slug },
    { $set: { [`sections.${key}`]: value, updatedBy: userId } },
    { new: true },
  ).lean();
  if (!page) throw AppError.notFound('Page');
  revalidate(slug, page.path);
  return page;
};

const removeSection = async (slug: string, key: string, userId: string) => {
  const page = await Page.findOneAndUpdate(
    { slug },
    { $unset: { [`sections.${key}`]: '' }, $set: { updatedBy: userId } },
    { new: true },
  ).lean();
  if (!page) throw AppError.notFound('Page');
  revalidate(slug, page.path);
  return page;
};

const remove = async (slug: string) => {
  const page = await Page.findOneAndDelete({ slug });
  if (!page) throw AppError.notFound('Page');
  revalidate(slug, page.path);
};

export const pageService = { getPublic, listAdmin, getAdmin, upsert, setSection, removeSection, remove };
