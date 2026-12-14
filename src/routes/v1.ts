import { Router } from 'express';

import { requireAuth, requireRole } from '@/core/middleware/auth.js';
import { visitorsAdminRoutes, visitorsPublicRoutes } from '@/modules/visitors/visitors.routes.js';
import { analyticsAdminRoutes, analyticsPublicRoutes } from '@/modules/analytics/analytics.routes.js';
import { authRoutes } from '@/modules/auth/auth.routes.js';
import { deliveryAdminRoutes } from '@/modules/delivery/delivery.routes.js';
import { blogAdminRoutes, blogPublicRoutes } from '@/modules/blog/blog.routes.js';
import {
  careerEnquiryAdminRoutes,
  careerEnquiryPublicRoutes,
} from '@/modules/career-enquiries/career-enquiry.routes.js';
import { contactAdminRoutes, contactPublicRoutes } from '@/modules/contact/contact.routes.js';
import {
  courseCategoryAdminRoutes,
  courseCategoryPublicRoutes,
} from '@/modules/course-categories/course-category.routes.js';
import { courseAdminRoutes, coursePublicRoutes } from '@/modules/courses/course.routes.js';
import {
  formSubmissionAdminRoutes,
  formSubmissionPublicRoutes,
} from '@/modules/form-submissions/form-submission.routes.js';
import { galleryAdminRoutes, galleryPublicRoutes } from '@/modules/gallery/gallery.routes.js';
import { healthRoutes } from '@/modules/health/health.routes.js';
import { mediaAdminRoutes } from '@/modules/media/media.routes.js';
import { navigationAdminRoutes, navigationPublicRoutes } from '@/modules/navigation/navigation.routes.js';
import { pageSeoAdminRoutes, pageSeoPublicRoutes } from '@/modules/page-seo/page-seo.routes.js';
import { pageAdminRoutes, pagePublicRoutes } from '@/modules/pages/page.routes.js';
import { settingsAdminRoutes, settingsPublicRoutes } from '@/modules/settings/settings.routes.js';
import { statsAdminRoutes } from '@/modules/stats/stats.routes.js';
import {
  testimonialAdminRoutes,
  testimonialPublicRoutes,
} from '@/modules/testimonials/testimonial.routes.js';
import { userAdminRoutes } from '@/modules/users/user.routes.js';
import { visibilityAdminRoutes } from '@/modules/visibility/index.js';

/**
 * Public website API (read-only content + form submissions) and the admin API under /admin. Every /admin route
 * requires a signed-in user; content routes need `editor`, inboxes/settings/users need `admin` (see each mount).
 */
const editor = requireRole('editor');
const admin = requireRole('admin');

const adminApi = Router()
  .use(requireAuth)
  // Content (editor+)
  .use('/stats', editor, statsAdminRoutes)
  .use('/analytics', editor, analyticsAdminRoutes)
  .use('/visitors', editor, visitorsAdminRoutes)
  .use('/courses', editor, courseAdminRoutes)
  .use('/course-categories', editor, courseCategoryAdminRoutes)
  .use('/blog', editor, blogAdminRoutes)
  .use('/pages', editor, pageAdminRoutes)
  .use('/seo', editor, pageSeoAdminRoutes)
  .use('/navigation', editor, navigationAdminRoutes)
  .use('/testimonials', editor, testimonialAdminRoutes)
  .use('/gallery', editor, galleryAdminRoutes)
  .use('/media', editor, mediaAdminRoutes)
  // Personal data, settings, accounts (admin+)
  .use('/contacts', admin, contactAdminRoutes)
  .use('/career-enquiries', admin, careerEnquiryAdminRoutes)
  .use('/form-submissions', admin, formSubmissionAdminRoutes)
  .use('/settings', settingsAdminRoutes)
  .use('/delivery', deliveryAdminRoutes)
  .use('/users', userAdminRoutes)
  // AI / search visibility tracker: manual entry is editor+, everything else admin+ (enforced inside the router)
  .use('/visibility', editor, visibilityAdminRoutes);

export const apiV1 = Router()
  .use('/health', healthRoutes)
  .use('/auth', authRoutes)
  // Public website API
  .use('/settings', settingsPublicRoutes)
  .use('/navigation', navigationPublicRoutes)
  .use('/pages', pagePublicRoutes)
  .use('/seo', pageSeoPublicRoutes)
  .use('/courses', coursePublicRoutes)
  .use('/course-categories', courseCategoryPublicRoutes)
  .use('/blog', blogPublicRoutes)
  .use('/testimonials', testimonialPublicRoutes)
  .use('/gallery', galleryPublicRoutes)
  .use('/contact', contactPublicRoutes)
  .use('/career-enquiries', careerEnquiryPublicRoutes)
  .use('/forms', formSubmissionPublicRoutes)
  .use('/analytics', analyticsPublicRoutes)
  .use('/track', visitorsPublicRoutes)
  // Admin dashboard API
  .use('/admin', adminApi);
