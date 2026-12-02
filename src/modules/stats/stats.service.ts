import type { Model } from 'mongoose';

import { Blog } from '@/modules/blog/blog.model.js';
import { CareerEnquiry } from '@/modules/career-enquiries/career-enquiry.model.js';
import { Contact } from '@/modules/contact/contact.model.js';
import { Course } from '@/modules/courses/course.model.js';
import { FormSubmission } from '@/modules/form-submissions/form-submission.model.js';
import { GalleryItem } from '@/modules/gallery/gallery.model.js';
import { Upload } from '@/modules/media/media.model.js';
import { PageSeo } from '@/modules/page-seo/page-seo.model.js';
import { Page } from '@/modules/pages/page.model.js';
import { ProgrammeType } from '@/modules/programme-types/programme-type.model.js';
import { TeamMember } from '@/modules/team-members/team-member.model.js';
import { Testimonial } from '@/modules/testimonials/testimonial.model.js';
import { User } from '@/modules/users/user.model.js';

/** Counts for the dashboard overview and the sidebar badges. */
interface InboxCounts {
  total: number;
  new: number;
  unread: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- counting works on any Mongoose model
const inboxCounts = async (model: Model<any>): Promise<InboxCounts> => {
  const [total, newCount, unread] = await Promise.all([
    model.estimatedDocumentCount(),
    model.countDocuments({ status: 'new' }),
    model.countDocuments({ isRead: false }),
  ]);
  return { total, new: newCount, unread };
};

const publishedSplit = async (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- counting works on any Mongoose model
  model: Model<any>,
  publishedFilter: Record<string, unknown>,
) => {
  const [total, published] = await Promise.all([
    model.estimatedDocumentCount(),
    model.countDocuments(publishedFilter),
  ]);
  return { total, published, draft: total - published };
};

const content = async () => {
  const [
    courses,
    blogPosts,
    seoEntries,
    pages,
    testimonials,
    gallery,
    media,
    bytes,
    programmeTypes,
    teamMembers,
  ] = await Promise.all([
    publishedSplit(Course, { isPublished: true }),
    publishedSplit(Blog, { status: 'published' }),
    PageSeo.estimatedDocumentCount(),
    Page.estimatedDocumentCount(),
    publishedSplit(Testimonial, { isPublished: true }),
    GalleryItem.estimatedDocumentCount(),
    Upload.estimatedDocumentCount(),
    Upload.aggregate<{ bytes: number }>([{ $group: { _id: null, bytes: { $sum: '$size' } } }]),
    ProgrammeType.estimatedDocumentCount(),
    publishedSplit(TeamMember, { isPublished: true }),
  ]);
  return {
    courses,
    blogPosts,
    seoEntries,
    pages,
    testimonials,
    gallery,
    media: { total: media, bytes: bytes[0]?.bytes ?? 0 },
    programmeTypes,
    teamMembers,
  };
};

type RecentKind = 'form' | 'contact' | 'career';

interface RecentRow {
  kind: RecentKind;
  id: string;
  title: string;
  subtitle: string;
  formKey?: string;
  status: string;
  isRead: boolean;
  createdAt: Date;
}

const RECENT_LIMIT = 8;

const recent = async (): Promise<RecentRow[]> => {
  const [forms, contacts, careers] = await Promise.all([
    FormSubmission.find()
      .sort({ createdAt: -1 })
      .limit(RECENT_LIMIT)
      .select('formKey formName fields status isRead createdAt')
      .lean(),
    Contact.find()
      .sort({ createdAt: -1 })
      .limit(RECENT_LIMIT)
      .select('fullName email subject status isRead createdAt')
      .lean(),
    CareerEnquiry.find()
      .sort({ createdAt: -1 })
      .limit(RECENT_LIMIT)
      .select('fullName email position status isRead createdAt')
      .lean(),
  ]);
  const rows: RecentRow[] = [
    ...forms.map((row): RecentRow => ({
      kind: 'form',
      id: String(row._id),
      title: row.fields.find((f) => /name/i.test(f.key))?.value || row.formName,
      subtitle: row.formName,
      formKey: row.formKey,
      status: row.status,
      isRead: row.isRead,
      createdAt: row.createdAt,
    })),
    ...contacts.map((row): RecentRow => ({
      kind: 'contact',
      id: String(row._id),
      title: row.fullName,
      subtitle: row.subject,
      status: row.status,
      isRead: row.isRead,
      createdAt: row.createdAt,
    })),
    ...careers.map((row): RecentRow => ({
      kind: 'career',
      id: String(row._id),
      title: row.fullName,
      subtitle: row.position || 'Career enquiry',
      status: row.status,
      isRead: row.isRead,
      createdAt: row.createdAt,
    })),
  ];
  return rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, RECENT_LIMIT);
};

/**
 * Overview numbers. Content counts are for every editor; inbox counts and recent submissions contain personal data,
 * so they are only included for `admin` and above (the inboxes themselves are admin-only).
 */
const overview = async (includeInboxes: boolean, includeUsers: boolean) => {
  const [contentStats, inboxes, users] = await Promise.all([
    content(),
    includeInboxes
      ? Promise.all([inboxCounts(FormSubmission), inboxCounts(Contact), inboxCounts(CareerEnquiry), recent()])
      : null,
    includeUsers ? User.countDocuments({ isActive: true }) : null,
  ]);
  return {
    content: contentStats,
    inbox: inboxes
      ? { forms: inboxes[0], contacts: inboxes[1], careerEnquiries: inboxes[2], recent: inboxes[3] }
      : null,
    users,
  };
};

export const statsService = { overview };
