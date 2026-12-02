import { endpoint } from '@/core/http/endpoint.js';
import { currentUserId } from '@/core/middleware/auth.js';

import { isAiSyncEnabled, syncAiPosts } from './blog.ai-sync.js';
import { blogSchemas } from './blog.schema.js';
import { blogService } from './blog.service.js';

export const blogController = {
  listPublic: endpoint(blogSchemas.publicList, async ({ query }) => blogService.listPublic(query)),
  tags: endpoint({}, async () => ({ data: await blogService.tags() })),
  getPublic: endpoint(blogSchemas.publicBySlug, async ({ params }) => ({
    data: await blogService.getPublicBySlug(params.slug),
  })),

  listAdmin: endpoint(blogSchemas.adminList, async ({ query }) => blogService.listAdmin(query)),
  meta: endpoint({}, async () => ({ data: await blogService.adminMeta() })),
  aiStatus: endpoint({}, () => ({ data: { enabled: isAiSyncEnabled() } })),
  get: endpoint(blogSchemas.byId, async ({ params }) => ({ data: await blogService.getById(params.id) })),
  create: endpoint(blogSchemas.create, async ({ body, req }) => ({
    status: 201,
    message: 'Post created',
    data: await blogService.create(body, currentUserId(req)),
  })),
  update: endpoint(blogSchemas.update, async ({ params, body, req }) => ({
    message: 'Post saved',
    data: await blogService.update(params.id, body, currentUserId(req)),
  })),
  remove: endpoint(blogSchemas.byId, async ({ params }) => {
    await blogService.remove(params.id);
    return { message: 'Post deleted', data: null };
  }),
  syncAi: endpoint({}, async ({ req }) => ({
    message: 'AIBlogWrite sync finished',
    data: await syncAiPosts(currentUserId(req)),
  })),
};
