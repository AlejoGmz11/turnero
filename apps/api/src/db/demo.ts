import bcrypt from 'bcryptjs';
import { DateTime } from 'luxon';
import { pool } from '../shared/db.js';
import { AppError } from '../shared/errors.js';
import { logger } from '../shared/logger.js';
import { createBooking } from '../modules/bookings/bookings.service.js';
import { getAvailability } from '../modules/calendar/calendar.service.js';
import { findBusinessBySlug } from '../modules/business/business.repo.js';
import { listServices, replaceAvailabilityRules } from '../modules/resources/resources.service.js';

/**
 * Datos de ejemplo: un complejo de fútbol 5 y una barbería.
 * Idempotente: si el negocio ya existe, lo saltea. Credenciales de DEMO (no usar en producción):
 *   owner@futbol5.demo / demo1234      owner@barberia.demo / demo1234
 */
export const DEMO_PASSWORD = 'demo1234';

interface BusinessSeed {
  slug: string;
  name: string;
  kind: string;
  stepMinutes: number;
  autoConfirm: boolean;
  minLeadMinutes: number;
  cancelLimitHours: number;
  owner: { name: string; email: string };
  services: { name: string; durationMinutes: number; priceCents: number }[];
  resources: { name: string; description?: string; rules: { weekdays: number[]; windows: [string, string][] }[] }[];
  demoCustomers: { name: string; email?: string; phone?: string }[];
  /** Seña online por turno (centavos). */
  depositCents?: number;
}

const weekdays = [1, 2, 3, 4, 5];
const weekend = [6, 7];

const SEEDS: BusinessSeed[] = [
  {
    slug: 'futbol5-la-doce',
    name: 'Fútbol 5 La Doce',
    kind: 'futbol5',
    stepMinutes: 60,
    autoConfirm: false, // el complejo confirma cada reserva a mano (seña)
    minLeadMinutes: 60,
    cancelLimitHours: 12,
    depositCents: 500_000, // seña de $5.000 por Mercado Pago (simulado en la demo)
    owner: { name: 'Dueño La Doce', email: 'owner@futbol5.demo' },
    services: [{ name: 'Turno de 1 hora', durationMinutes: 60, priceCents: 2_400_000 }],
    resources: [
      { name: 'Cancha 1', description: 'Césped sintético, techada', rules: [{ weekdays, windows: [['16:00', '24:00']] }, { weekdays: weekend, windows: [['10:00', '24:00']] }] },
      { name: 'Cancha 2', description: 'Césped sintético, descubierta', rules: [{ weekdays, windows: [['16:00', '24:00']] }, { weekdays: weekend, windows: [['10:00', '24:00']] }] },
      { name: 'Cancha 3', description: 'Cancha chica (5 vs 5)', rules: [{ weekdays, windows: [['17:00', '23:00']] }, { weekdays: weekend, windows: [['10:00', '23:00']] }] },
    ],
    demoCustomers: [
      { name: 'Los Pibes del Barrio', phone: '+5493515550101' },
      { name: 'Matías Gómez', email: 'matias@example.com', phone: '+5493515550102' },
      { name: 'Empleados del Banco', email: 'banco@example.com' },
    ],
  },
  {
    slug: 'barberia-don-corte',
    name: 'Barbería Don Corte',
    kind: 'barberia',
    stepMinutes: 15,
    autoConfirm: true,
    minLeadMinutes: 30,
    cancelLimitHours: 2,
    owner: { name: 'Dueño Don Corte', email: 'owner@barberia.demo' },
    services: [
      { name: 'Corte', durationMinutes: 30, priceCents: 900_000 },
      { name: 'Barba', durationMinutes: 20, priceCents: 600_000 },
      { name: 'Corte + barba', durationMinutes: 50, priceCents: 1_350_000 },
    ],
    resources: [
      { name: 'Juan', description: 'Barbero senior', rules: [{ weekdays: [2, 3, 4, 5], windows: [['09:00', '13:00'], ['15:00', '20:00']] }, { weekdays: [6], windows: [['09:00', '14:00']] }] },
      { name: 'Marcos', description: 'Degradés y diseños', rules: [{ weekdays: [2, 3, 4, 5], windows: [['10:00', '13:00'], ['15:00', '20:00']] }, { weekdays: [6], windows: [['09:00', '14:00']] }] },
      { name: 'Lucía', description: 'Cortes clásicos y barba', rules: [{ weekdays: [3, 4, 5], windows: [['15:00', '20:00']] }] },
    ],
    demoCustomers: [
      { name: 'Santiago Ruiz', email: 'santi@example.com', phone: '+5493515550201' },
      { name: 'Facundo Díaz', phone: '+5493515550202' },
      { name: 'Nicolás Paz', email: 'nico@example.com' },
    ],
  },
];

async function seedBusiness(seed: BusinessSeed): Promise<void> {
  const exists = await pool.query('SELECT 1 FROM businesses WHERE slug = $1', [seed.slug]);
  if (exists.rowCount) {
    logger.info(`Demo: ${seed.name} ya existe, se omite`);
    return;
  }

  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO businesses (slug, name, kind, timezone, slot_step_minutes, auto_confirm, min_lead_minutes, cancel_limit_hours)
     VALUES ($1, $2, $3, 'America/Argentina/Cordoba', $4, $5, $6, $7) RETURNING id`,
    [seed.slug, seed.name, seed.kind, seed.stepMinutes, seed.autoConfirm, seed.minLeadMinutes, seed.cancelLimitHours],
  );
  const businessId = rows[0]!.id;

  await pool.query('INSERT INTO users (business_id, email, password_hash, name) VALUES ($1, $2, $3, $4)', [
    businessId,
    seed.owner.email,
    await bcrypt.hash(DEMO_PASSWORD, 10),
    seed.owner.name,
  ]);

  const serviceIds: string[] = [];
  for (const s of seed.services) {
    const r = await pool.query<{ id: string }>(
      'INSERT INTO services (business_id, name, duration_minutes, price_cents) VALUES ($1, $2, $3, $4) RETURNING id',
      [businessId, s.name, s.durationMinutes, s.priceCents],
    );
    serviceIds.push(r.rows[0]!.id);
  }

  let position = 0;
  for (const res of seed.resources) {
    const r = await pool.query<{ id: string }>(
      'INSERT INTO resources (business_id, name, description, position) VALUES ($1, $2, $3, $4) RETURNING id',
      [businessId, res.name, res.description ?? null, position++],
    );
    const resourceId = r.rows[0]!.id;
    await pool.query('INSERT INTO resource_services (resource_id, service_id) SELECT $1, unnest($2::uuid[])', [resourceId, serviceIds]);
    const rules = res.rules.flatMap((g) => g.weekdays.flatMap((weekday) => g.windows.map(([start, end]) => ({ weekday, start, end }))));
    await replaceAvailabilityRules(businessId, resourceId, rules);
  }

  await seedDemoBookings(seed);
  // La seña se activa DESPUÉS de los turnos de ejemplo (si no, nacerían esperando un pago que nadie hace).
  if (seed.depositCents) await pool.query('UPDATE services SET deposit_cents = $2 WHERE business_id = $1', [businessId, seed.depositCents]);
  logger.info(`Demo: ${seed.name} creado (${seed.resources.length} recursos, ${seed.services.length} servicios, owner ${seed.owner.email})`);
}

/** Algunos turnos de ejemplo en los próximos días, creados con el servicio real (respetan todas las reglas). */
async function seedDemoBookings(seed: BusinessSeed): Promise<void> {
  const business = await findBusinessBySlug(pool, seed.slug);
  const [service] = await listServices(pool, business.id);
  if (!service) return;

  let customer = 0;
  let days = 0;
  for (let offset = 1; offset <= 10 && days < 3; offset++) {
    const date = DateTime.now().setZone(business.timezone).plus({ days: offset }).toISODate()!;
    const availability = await getAvailability(pool, business, { serviceId: service.id, date });
    if (availability.resources.every((r) => r.slots.length === 0)) continue; // día cerrado
    days++;
    for (const [i, res] of availability.resources.slice(0, 2).entries()) {
      const slot = res.slots[Math.min(2 + i * 3, res.slots.length - 1)];
      if (!slot) continue;
      const c = seed.demoCustomers[customer++ % seed.demoCustomers.length]!;
      try {
        await createBooking(business, {
          resourceId: res.id,
          serviceId: service.id,
          startAt: new Date(slot.startAt),
          customer: { name: c.name, email: c.email, phone: c.phone },
          // Con seña activa, un turno "del cliente" quedaría esperando un pago que nadie hace: se carga como del dueño.
          source: service.depositCents > 0 ? 'OWNER' : 'CUSTOMER',
          idempotencyKey: `seed-${seed.slug}-${date}-${res.id}`,
        });
      } catch (err) {
        // Al reponer la demo, ese día ya tiene su turno de ejemplo (o el horario lo tomó un visitante): se sigue.
        if (!(err instanceof AppError)) throw err;
      }
    }
  }
}

/** Crea los negocios de demo que falten. Idempotente. */
export async function seedDemo(): Promise<void> {
  for (const seed of SEEDS) await seedBusiness(seed);
}

/**
 * Para la demo pública: los turnos de ejemplo son "de los próximos días", así que con el paso del
 * tiempo quedan en el pasado. Esto agrega turnos de ejemplo en los días que vienen (sin duplicar).
 */
export async function topUpDemoBookings(): Promise<void> {
  for (const seed of SEEDS) {
    const exists = await pool.query('SELECT 1 FROM businesses WHERE slug = $1', [seed.slug]);
    if (exists.rowCount) await seedDemoBookings(seed);
  }
}
