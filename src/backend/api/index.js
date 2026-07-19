import express from 'express';
import healthRoutes from './health.js';
import authRoutes from './auth.js';
import jobsRoutes from './jobs.js';
import datasetsRoutes from './datasets.js';
import modelsRoutes from './models.js';
import optimizationsRoutes from './optimizations.js';
import aiRoutes from './ai.js';
import setupRoutes from './setup.js';
import sopRoutes from './sop.js';
import organizationRoutes from './organization.js';
import settingsRoutes from './settings.js';
import forecastsRoutes from './forecasts.js';
import externalFeaturesRoutes from './externalFeatures.js';
import adminRoutes from './admin.js';
import fieldMappingRoutes from '../fieldMappingRoutes.js';
import fieldDefinitionRoutes from '../fieldDefinitionRoutes.js';
import { authenticateToken, enforceTenantRole, resolveTenantContext } from '../auth.js';
import { auditSupportMutation } from '../adminAudit.js';

const router = express.Router();

// Mount all route modules
router.use('/', healthRoutes);
router.use('/auth', authRoutes);
router.use('/admin', adminRoutes);

// Every remaining API module operates inside an authenticated tenant. Support
// sessions replace the company context only after server-side validation.
router.use(authenticateToken, resolveTenantContext, enforceTenantRole, auditSupportMutation);
router.use('/jobs', jobsRoutes);
router.use('/', datasetsRoutes);
router.use('/models', modelsRoutes);
router.use('/optimizations', optimizationsRoutes);
router.use('/', aiRoutes);
router.use('/setup', setupRoutes);
router.use('/sop-cycles', sopRoutes);
router.use('/', organizationRoutes);
router.use('/settings', settingsRoutes);
router.use('/forecast', forecastsRoutes);
router.use('/external-features', externalFeaturesRoutes);
router.use('/field-mappings', fieldMappingRoutes);
router.use('/field-definitions', fieldDefinitionRoutes);

export default router;
