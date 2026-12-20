import { maxLength, minLength, required, schema, validate } from '@angular/forms/signals';

export interface CustomerModel {
  name: string;
  email: string;
  phone: string;
  notes: string;
}

export const emptyCustomer = (): CustomerModel => ({ name: '', email: '', phone: '', notes: '' });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Misma regla que el backend (bookings.schemas.ts): el nombre sale en los recordatorios, sin links. */
const LINK_LIKE = /(:\/\/|www\.|@|[a-z0-9-]+\.[a-z]{2,}(?:\/|\b)|[\r\n<>])/i;
const normalizePhone = (s: string) => s.replace(/[\s\-().]/g, '');

/**
 * Reglas de los datos del cliente, compartidas por la reserva pública y la carga manual del panel.
 * El backend vuelve a validar todo (es la autoridad); esto es para dar feedback inmediato.
 */
export const customerSchema = schema<CustomerModel>((path) => {
  required(path.name, { message: 'Ingresá el nombre' });
  minLength(path.name, 2, { message: 'El nombre es muy corto' });
  maxLength(path.name, 80, { message: 'Máximo 80 caracteres' });
  validate(path.name, ({ value }) =>
    LINK_LIKE.test(value()) ? { kind: 'link', message: 'El nombre no puede tener links, emails ni dominios' } : null,
  );

  // Hace falta al menos un medio de contacto; cada regla se re-evalúa sola cuando cambia el otro campo.
  validate(path.email, ({ value, valueOf }) => {
    const email = value().trim();
    if (!email && !valueOf(path.phone).trim()) return { kind: 'contact', message: 'Indicá un email o un teléfono' };
    if (email && !EMAIL_RE.test(email)) return { kind: 'email', message: 'El email no es válido' };
    return null;
  });
  validate(path.phone, ({ value }) => {
    const phone = normalizePhone(value());
    if (phone && !/^\+?\d{8,15}$/.test(phone)) return { kind: 'phone', message: 'Usá 8 a 15 dígitos, con código de área' };
    return null;
  });
  maxLength(path.notes, 500, { message: 'Máximo 500 caracteres' });
});

/** Arma el cuerpo de la API omitiendo los campos vacíos. */
export function toCustomerPayload(model: CustomerModel) {
  return {
    customer: {
      name: model.name.trim(),
      ...(model.email.trim() ? { email: model.email.trim() } : {}),
      ...(model.phone.trim() ? { phone: normalizePhone(model.phone) } : {}),
    },
    ...(model.notes.trim() ? { notes: model.notes.trim() } : {}),
  };
}
