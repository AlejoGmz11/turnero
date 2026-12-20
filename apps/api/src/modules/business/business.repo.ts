import type { Db } from '../../shared/db.js';
import { notFound } from '../../shared/errors.js';

export interface Business {
  id: string;
  slug: string;
  name: string;
  kind: string;
  timezone: string;
  slotStepMinutes: number;
  autoConfirm: boolean;
  minLeadMinutes: number;
  maxAdvanceDays: number;
  cancelLimitHours: number;
}

interface BusinessRow {
  id: string;
  slug: string;
  name: string;
  kind: string;
  timezone: string;
  slot_step_minutes: number;
  auto_confirm: boolean;
  min_lead_minutes: number;
  max_advance_days: number;
  cancel_limit_hours: number;
}

const toBusiness = (r: BusinessRow): Business => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  kind: r.kind,
  timezone: r.timezone,
  slotStepMinutes: r.slot_step_minutes,
  autoConfirm: r.auto_confirm,
  minLeadMinutes: r.min_lead_minutes,
  maxAdvanceDays: r.max_advance_days,
  cancelLimitHours: r.cancel_limit_hours,
});

export async function findBusinessBySlug(db: Db, slug: string): Promise<Business> {
  const { rows } = await db.query<BusinessRow>('SELECT * FROM businesses WHERE slug = $1', [slug]);
  if (!rows[0]) throw notFound('BUSINESS_NOT_FOUND', 'No existe ese negocio');
  return toBusiness(rows[0]);
}

export async function findBusinessById(db: Db, id: string): Promise<Business> {
  const { rows } = await db.query<BusinessRow>('SELECT * FROM businesses WHERE id = $1', [id]);
  if (!rows[0]) throw notFound('BUSINESS_NOT_FOUND', 'No existe ese negocio');
  return toBusiness(rows[0]);
}

export async function listBusinesses(db: Db): Promise<Pick<Business, 'slug' | 'name' | 'kind'>[]> {
  const { rows } = await db.query<BusinessRow>('SELECT * FROM businesses ORDER BY name');
  return rows.map((r) => ({ slug: r.slug, name: r.name, kind: r.kind }));
}
