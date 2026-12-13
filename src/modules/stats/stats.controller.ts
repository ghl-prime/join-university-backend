import { endpoint } from '@/core/http/endpoint.js';
import { ROLE_RANK } from '@/modules/users/user.schema.js';

import { statsService } from './stats.service.js';

export const statsController = {
  overview: endpoint({}, async ({ req }) => {
    const rank = req.auth ? ROLE_RANK[req.auth.role] : 0;
    return { data: await statsService.overview(rank >= ROLE_RANK.admin, rank >= ROLE_RANK.super_admin) };
  }),
};
