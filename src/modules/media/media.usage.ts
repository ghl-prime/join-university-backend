import { AppError } from '@/core/http/app-error.js';
import { escapeRegex } from '@/core/utils/text.js';
import { Blog } from '@/modules/blog/blog.model.js';
import { Course } from '@/modules/courses/course.model.js';
import { GalleryItem } from '@/modules/gallery/gallery.model.js';
import { PageSeo } from '@/modules/page-seo/page-seo.model.js';
import { Page } from '@/modules/pages/page.model.js';
import { SiteSettings } from '@/modules/settings/settings.model.js';
import { ProgrammeType } from '@/modules/programme-types/programme-type.model.js';
import { TeamMember } from '@/modules/team-members/team-member.model.js';
import { Testimonial } from '@/modules/testimonials/testimonial.model.js';

import { Upload } from './media.model.js';

export interface MediaReference {
  type:
    | 'course'
    | 'blog'
    | 'team-member'
    | 'programme-type'
    | 'testimonial'
    | 'gallery'
    | 'seo'
    | 'page'
    | 'settings';
  id: string;
  title: string;
  /** Admin dashboard path that edits the referencing record. */
  path: string;
  field: string;
}

/**
 * Where a library file is used. Content stores either the host-relative path (`/uploads/<file>`) or the absolute URL,
 * so records are matched on the unique stored filename.
 */
export const mediaUsage = async (id: string) => {
  const upload = await Upload.findById(id).lean();
  if (!upload) throw AppError.notFound('File');
  const needle = new RegExp(String.raw`/uploads/(?:[^\s"'<>]*/)?${escapeRegex(upload.filename)}(?![\w.-])`);
  const refs: MediaReference[] = [];

  const [courses, posts, testimonials, gallery, seo, pages, settings, team, programmeTypes] =
    await Promise.all([
      Course.find({
        $or: [{ 'image.src': needle }, { 'heroImage.src': needle }, { 'seo.ogImageUrl': needle }],
      })
        .select('title image heroImage seo')
        .lean(),
      Blog.find({
        $or: [{ 'coverImage.src': needle }, { 'seo.ogImageUrl': needle }, { content: needle }],
      })
        .select('title coverImage seo content')
        .lean(),
      Testimonial.find({ avatarUrl: needle }).select('name').lean(),
      GalleryItem.find({ $or: [{ src: needle }, { poster: needle }, { upload: upload._id }] })
        .select('album alt')
        .lean(),
      PageSeo.find({ $or: [{ ogImageUrl: needle }, { twitterImageUrl: needle }] })
        .select('pageSlug')
        .lean(),
      Page.find().select('slug title sections').lean(),
      SiteSettings.findOne({ key: 'site' }).select('defaultOgImage googleReviews').lean(),
      TeamMember.find({ 'photo.src': needle }).select('name').lean(),
      ProgrammeType.find({ iconSrc: needle }).select('name').lean(),
    ]);

  for (const course of courses) {
    const field = needle.test(course.image?.src ?? '')
      ? 'Featured image'
      : needle.test(course.heroImage?.src ?? '')
        ? 'Hero image'
        : 'Social image';
    refs.push({
      type: 'course',
      id: String(course._id),
      title: course.title,
      path: `/dashboard/courses/${String(course._id)}`,
      field,
    });
  }
  for (const post of posts) {
    const field = needle.test(post.coverImage?.src ?? '')
      ? 'Cover image'
      : needle.test(post.seo?.ogImageUrl ?? '')
        ? 'Social image'
        : 'Post body';
    refs.push({
      type: 'blog',
      id: String(post._id),
      title: post.title,
      path: `/dashboard/blog/${String(post._id)}`,
      field,
    });
  }
  for (const row of testimonials) {
    refs.push({
      type: 'testimonial',
      id: String(row._id),
      title: row.name,
      path: '/dashboard/testimonials',
      field: 'Avatar',
    });
  }
  for (const row of team) {
    refs.push({
      type: 'team-member',
      id: String(row._id),
      title: row.name,
      path: '/dashboard/team',
      field: 'Photo',
    });
  }
  for (const row of programmeTypes) {
    refs.push({
      type: 'programme-type',
      id: String(row._id),
      title: row.name,
      path: '/dashboard/courses/programme-types',
      field: 'Icon',
    });
  }
  for (const item of gallery) {
    refs.push({
      type: 'gallery',
      id: String(item._id),
      title: item.alt || item.album,
      path: '/dashboard/gallery',
      field: 'Gallery item',
    });
  }
  for (const row of seo) {
    refs.push({
      type: 'seo',
      id: String(row._id),
      title: row.pageSlug,
      path: `/dashboard/seo/${String(row._id)}`,
      field: 'Social image',
    });
  }
  for (const page of pages) {
    if (needle.test(JSON.stringify(page.sections ?? {}))) {
      refs.push({
        type: 'page',
        id: String(page._id),
        title: page.title,
        path: `/dashboard/pages/${page.slug}`,
        field: 'Page content',
      });
    }
  }
  if (
    settings &&
    (needle.test(settings.defaultOgImage?.src ?? '') ||
      needle.test(settings.googleReviews?.avatar?.src ?? ''))
  ) {
    refs.push({
      type: 'settings',
      id: String(settings._id),
      title: 'Site settings',
      path: '/dashboard/settings',
      field: 'Default social image / reviews avatar',
    });
  }
  return { total: refs.length, references: refs };
};
