import type { FilterQuery, Model } from 'mongoose';

import { attachmentLink, attachmentOf, removeAttachment, withAttachmentUrl } from '@/core/attachments.js';
import { AppError } from '@/core/http/app-error.js';
import {
  type InboxExportQuery,
  type InboxListQuery,
  type InboxUpdate,
  dateRange,
} from '@/core/submissions.js';
import { type CsvColumn, toCsv } from '@/core/utils/csv.js';
import { containsRegex, pageMeta } from '@/core/utils/text.js';

export type InboxRow = Record<string, unknown> & { _id: unknown; createdAt?: Date };

/**
 * Admin inbox operations shared by contacts, career enquiries and form submissions: paginated list with unread
 * count, CSV export, mark read / status / notes, delete. Records with a form attachment get its absolute URL in
 * responses, and deleting a record deletes the stored file.
 */
export const createInboxService = <T, TQueryHelpers, TMethods, TVirtuals, THydrated, TSchema>(
  model: Model<T, TQueryHelpers, TMethods, TVirtuals, THydrated, TSchema>,
  options: {
    label: string;
    searchFields: string[];
    csvColumns: CsvColumn<InboxRow>[];
    /** Extra exact-match query fields (e.g. `formKey`), applied to the list and the CSV export. */
    filterFields?: string[];
  },
) => {
  const searchFilter = (search?: string): FilterQuery<T> =>
    (search
      ? { $or: options.searchFields.map((field) => ({ [field]: containsRegex(search) })) }
      : {}) as FilterQuery<T>;

  const extraFilter = (query: object): FilterQuery<T> => {
    const values = query as Record<string, unknown>;
    const entries = (options.filterFields ?? [])
      .filter((field) => typeof values[field] === 'string' && values[field] !== '')
      .map((field) => [field, values[field]] as const);
    return Object.fromEntries(entries) as FilterQuery<T>;
  };

  const list = async (query: InboxListQuery) => {
    const filter = {
      ...extraFilter(query),
      ...searchFilter(query.search),
      ...(query.unread ? { isRead: false } : {}),
      ...(query.status ? { status: query.status } : {}),
    } as FilterQuery<T>;
    const [data, total, unread] = await Promise.all([
      model
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      model.countDocuments(filter),
      model.countDocuments({ isRead: false }),
    ]);
    return {
      data: (data as unknown as InboxRow[]).map(withAttachmentUrl),
      meta: { ...pageMeta(query.page, query.limit, total), unread },
    };
  };

  const exportCsv = async (query: InboxExportQuery) => {
    const filter = {
      ...extraFilter(query),
      ...dateRange(query),
      ...(query.status ? { status: query.status } : {}),
    } as FilterQuery<T>;
    const rows = (await model
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(50_000)
      .lean()) as unknown as InboxRow[];
    return toCsv(rows, options.csvColumns);
  };

  const get = async (id: string) => {
    const row = await model.findById(id).lean();
    if (!row) throw AppError.notFound(options.label);
    return withAttachmentUrl(row);
  };

  const update = async (id: string, input: InboxUpdate) => {
    const row = await model.findByIdAndUpdate(id, { $set: input }, { new: true, runValidators: true }).lean();
    if (!row) throw AppError.notFound(options.label);
    return withAttachmentUrl(row);
  };

  const remove = async (id: string) => {
    const row = await model.findByIdAndDelete(id).lean();
    if (!row) throw AppError.notFound(options.label);
    await removeAttachment(attachmentOf(row));
  };

  const bulkUpdate = async (ids: string[], input: Pick<InboxUpdate, 'isRead' | 'status'>) => {
    const result = await model.updateMany({ _id: { $in: ids } }, { $set: input });
    return { matched: result.matchedCount, modified: result.modifiedCount };
  };

  const bulkRemove = async (ids: string[]) => {
    const filter = { _id: { $in: ids } } as FilterQuery<T>;
    const rows = (await model.find(filter).lean()) as unknown as InboxRow[];
    await model.deleteMany(filter);
    await Promise.all(rows.map((row) => removeAttachment(attachmentOf(row))));
    return { deleted: rows.length };
  };

  return { list, exportCsv, get, update, remove, bulkUpdate, bulkRemove };
};

/** CSV column for records that can carry a form attachment (absolute link). */
export const attachmentColumn: CsvColumn<InboxRow> = {
  header: 'Attachment',
  value: (row) => attachmentLink(attachmentOf(row)),
};

/** Columns every inbox export ends with. */
export const triageColumns: CsvColumn<InboxRow>[] = [
  { header: 'Status', value: (row) => row.status },
  { header: 'Read', value: (row) => (row.isRead ? 'yes' : 'no') },
  { header: 'Admin notes', value: (row) => row.adminNotes },
  { header: 'Page URL', value: (row) => row.pageUrl },
  { header: 'Received', value: (row) => row.createdAt },
];
