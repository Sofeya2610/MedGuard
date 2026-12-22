import type { Router } from 'express';
import type { AppDeps } from '../core/deps.js';
import { authRoutes } from './auth/routes.js';
import { userRoutes } from './users/routes.js';
import { catalogRoutes } from './catalog/routes.js';
import { interactionRoutes } from './interaction/routes.js';
import { prescriptionRoutes } from './prescriptions/routes.js';
import { schedulingRoutes } from './scheduling/routes.js';
import { registerSchedulingListeners } from './scheduling/service.js';
import { channelRoutes } from './notifications/channels.routes.js';
import { inboxRoutes } from './notifications/inbox.routes.js';
import { intakeRoutes } from './adherence/intake.routes.js';
import { careRoutes } from './care/routes.js';
import { reportRoutes } from './reports/routes.js';
import { adminRoutes } from './admin/routes.js';
import { CompatibilityService } from './interaction/service.js';

/** Mounts every feature module under /api/v1. */
export function mountModules(api: Router, deps: AppDeps): void {
  const compat = new CompatibilityService(deps);
  api.use('/auth', authRoutes(deps));
  api.use(userRoutes(deps));
  api.use(catalogRoutes(deps));
  api.use(interactionRoutes(deps, compat));
  api.use(prescriptionRoutes(deps, compat));
  api.use(schedulingRoutes(deps));
  registerSchedulingListeners(deps);
  api.use(channelRoutes(deps));
  api.use(inboxRoutes(deps));
  api.use(intakeRoutes(deps));
  api.use(careRoutes(deps));
  api.use(reportRoutes(deps));
  api.use(adminRoutes(deps));
}
