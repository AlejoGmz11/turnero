import { Router } from 'express';
import { pool } from '../../shared/db.js';
import { parse, uuidParam } from '../../shared/http.js';
import { currentBusiness } from '../auth/auth.routes.js';
import {
  createBlock,
  createResource,
  createService,
  deleteBlock,
  getAvailabilityRules,
  listBlocks,
  listResources,
  listServices,
  replaceAvailabilityRules,
  updateResource,
  updateService,
} from './resources.service.js';
import {
  createBlockSchema,
  createResourceSchema,
  createServiceSchema,
  listBlocksQuery,
  replaceRulesSchema,
  updateResourceSchema,
  updateServiceSchema,
} from './resources.schemas.js';

/** Todo el router va detrás de requireAuth y opera sobre el negocio del token. */
export const resourcesAdminRouter = Router();

resourcesAdminRouter.get('/resources', async (req, res) => {
  const b = await currentBusiness(req);
  res.json({ resources: await listResources(pool, b.id) });
});

resourcesAdminRouter.post('/resources', async (req, res) => {
  const b = await currentBusiness(req);
  res.status(201).json({ resource: await createResource(b.id, parse(createResourceSchema, req.body)) });
});

resourcesAdminRouter.patch('/resources/:id', async (req, res) => {
  const b = await currentBusiness(req);
  res.json({ resource: await updateResource(b.id, uuidParam(req, 'id'), parse(updateResourceSchema, req.body)) });
});

resourcesAdminRouter.get('/resources/:id/availability', async (req, res) => {
  const b = await currentBusiness(req);
  res.json({ rules: await getAvailabilityRules(pool, b.id, uuidParam(req, 'id')) });
});

resourcesAdminRouter.put('/resources/:id/availability', async (req, res) => {
  const b = await currentBusiness(req);
  const { rules } = parse(replaceRulesSchema, req.body);
  res.json({ rules: await replaceAvailabilityRules(b.id, uuidParam(req, 'id'), rules) });
});

resourcesAdminRouter.get('/services', async (req, res) => {
  const b = await currentBusiness(req);
  res.json({ services: await listServices(pool, b.id) });
});

resourcesAdminRouter.post('/services', async (req, res) => {
  const b = await currentBusiness(req);
  res.status(201).json({ service: await createService(b.id, parse(createServiceSchema, req.body)) });
});

resourcesAdminRouter.patch('/services/:id', async (req, res) => {
  const b = await currentBusiness(req);
  res.json({ service: await updateService(b.id, uuidParam(req, 'id'), parse(updateServiceSchema, req.body)) });
});

resourcesAdminRouter.get('/blocks', async (req, res) => {
  const b = await currentBusiness(req);
  res.json({ blocks: await listBlocks(pool, b.id, parse(listBlocksQuery, req.query)) });
});

resourcesAdminRouter.post('/blocks', async (req, res) => {
  const b = await currentBusiness(req);
  res.status(201).json({ block: await createBlock(b.id, parse(createBlockSchema, req.body)) });
});

resourcesAdminRouter.delete('/blocks/:id', async (req, res) => {
  const b = await currentBusiness(req);
  await deleteBlock(b.id, uuidParam(req, 'id'));
  res.status(204).end();
});
