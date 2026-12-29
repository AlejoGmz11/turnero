import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// .env en la raíz del monorepo (opcional). Las variables ya definidas en el proceso tienen prioridad.
try {
  process.loadEnvFile(fileURLToPath(new URL('../../../../.env', import.meta.url)));
} catch {
  /* sin .env: se usan los defaults / variables del entorno */
}

const bool = (def: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(def)
    .transform((v) => v === 'true');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  // En Render, RENDER_EXTERNAL_URL trae la URL pública del servicio: se usa si no se configuró otra.
  PUBLIC_WEB_URL: z.string().default(process.env.RENDER_EXTERNAL_URL ?? 'http://localhost:5173'),
  /** Carpeta con la SPA compilada para servirla desde la API (despliegue de un solo servicio). */
  STATIC_DIR: z.string().default(''),
  // Saltos de proxy confiables (nginx delante = 1). Sin esto, detrás de un proxy todas las IP se ven iguales.
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  RATE_LIMIT_ENABLED: bool('true'),
  // postgres = contadores compartidos entre réplicas; memory = por proceso (más simple, para una sola instancia)
  RATE_LIMIT_STORE: z.enum(['postgres', 'memory']).default('postgres'),

  DATABASE_URL: z.string().default('postgres://turnero:turnero@localhost:5433/turnero'),
  DB_POOL_MAX: z.coerce.number().int().min(2).default(20),
  AUTO_MIGRATE: bool('true'),

  JWT_SECRET: z.string().min(16).default('dev-only-secret-change-me'),
  JWT_EXPIRES_IN: z.string().default('8h'),

  EMAIL_PROVIDER: z.enum(['mock', 'smtp']).default('mock'),
  WHATSAPP_PROVIDER: z.enum(['mock', 'cloud']).default('mock'),
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().int().default(1025),
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  SMTP_FROM: z.string().default('Turnero <no-reply@turnero.local>'),
  WHATSAPP_TOKEN: z.string().default(''),
  WHATSAPP_PHONE_NUMBER_ID: z.string().default(''),
  WHATSAPP_TEMPLATE_NAME: z.string().default(''),
  WHATSAPP_TEMPLATE_LANG: z.string().default('es_AR'),

  // Seña online. mock = checkout simulado (desarrollo, sin credenciales); mercadopago = Checkout Pro real.
  PAYMENT_PROVIDER: z.enum(['mock', 'mercadopago']).default('mock'),
  MP_ACCESS_TOKEN: z.string().default(''),
  MP_WEBHOOK_SECRET: z.string().default(''),
  /** URL pública de la API (la usa Mercado Pago para el webhook). */
  PUBLIC_API_URL: z.string().default(process.env.RENDER_EXTERNAL_URL ?? 'http://localhost:3000'),
  /** Minutos que se retiene el horario esperando la seña. */
  PAYMENT_HOLD_MINUTES: z.coerce.number().int().min(5).max(120).default(15),

  /** Demo pública: crea los negocios de ejemplo si faltan y repone turnos de ejemplo a futuro cada 6 h. */
  DEMO_MODE: bool('false'),

  WORKER_ENABLED: bool('true'),
  WORKER_INTERVAL_MS: z.coerce.number().int().min(1000).default(30_000),
  NOTIFICATION_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(3),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const detail = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`Variables de entorno inválidas:\n${detail}`);
}

export const env = parsed.data;

// Valores que están publicados en el repo (default del código, .env.example y docker-compose): nunca sirven en producción.
const PUBLIC_SECRETS = new Set(['dev-only-secret-change-me', 'cambiame-por-un-secreto-largo-y-aleatorio']);
if (env.NODE_ENV === 'production' && (PUBLIC_SECRETS.has(env.JWT_SECRET) || env.JWT_SECRET.length < 32)) {
  throw new Error(
    'JWT_SECRET inválido para producción: usá un valor propio de 32 caracteres o más (p. ej. node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64url\'))").',
  );
}
