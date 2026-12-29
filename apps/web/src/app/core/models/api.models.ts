/** Contratos de la API (espejo de los DTO del backend). Los instantes llegan en ISO-8601 UTC. */

export type BookingStatus = 'PENDING' | 'CONFIRMED' | 'CANCELLED';
export type NotificationStatus = 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';

export interface Slot {
  startAt: string;
  endAt: string;
}

export interface PublicBusiness {
  slug: string;
  name: string;
  kind: string;
  timezone: string;
  autoConfirm: boolean;
  slotStepMinutes: number;
  maxAdvanceDays: number;
  cancelLimitHours: number;
}

export interface PublicService {
  id: string;
  name: string;
  durationMinutes: number;
  priceCents: number;
  /** Seña que se paga online al reservar (0 = sin seña). */
  depositCents: number;
  resourceIds: string[];
}

export interface PublicResource {
  id: string;
  name: string;
  description: string | null;
}

export interface Catalog {
  business: PublicBusiness;
  services: PublicService[];
  resources: PublicResource[];
}

export interface Availability {
  date: string;
  timezone: string;
  service: { id: string; name: string; durationMinutes: number; priceCents: number };
  resources: { id: string; name: string; slots: Slot[] }[];
}

export interface Booking {
  id: string;
  resourceId: string;
  resourceName: string;
  serviceId: string;
  serviceName: string;
  startAt: string;
  endAt: string;
  status: BookingStatus;
  source: 'CUSTOMER' | 'OWNER';
  customer: { name: string; email: string | null; phone: string | null };
  notes: string | null;
  createdAt: string;
  cancelledAt: string | null;
  seriesId: string | null;
  payment: { status: 'NOT_REQUIRED' | 'PENDING' | 'PAID' | 'EXPIRED'; depositCents: number; dueAt: string | null; paidAt: string | null; checkoutUrl?: string | null };
  manageToken?: string;
}

export interface ManagedBooking {
  booking: Booking;
  business: { slug: string; name: string; timezone: string; cancelLimitHours: number };
}

export interface BookingList {
  items: Booking[];
  total: number;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  business: { id: string; slug: string; name: string; kind: string; timezone: string };
}

export interface AdminResource {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  position: number;
  serviceIds: string[];
}

export interface AdminService {
  id: string;
  name: string;
  durationMinutes: number;
  priceCents: number;
  depositCents: number;
  active: boolean;
  resourceIds: string[];
}

export interface AvailabilityRule {
  weekday: number;
  start: string;
  end: string;
}

export interface Block {
  id: string;
  resourceId: string;
  resourceName: string;
  startAt: string;
  endAt: string;
  reason: string | null;
}

export interface CalendarView {
  timezone: string;
  from: string;
  days: number;
  resources: { id: string; name: string; active: boolean; windows: { weekday: number; startMinute: number; endMinute: number }[] }[];
  bookings: Booking[];
  truncated: boolean;
  blocks: Block[];
}

export interface NotificationItem {
  id: string;
  bookingId: string;
  channel: 'EMAIL' | 'WHATSAPP';
  kind: 'REMINDER_24H' | 'REMINDER_2H' | 'WAITLIST_OPENING';
  status: NotificationStatus;
  scheduledFor: string;
  nextAttemptAt: string;
  attempts: number;
  lastError: string | null;
  skipReason: string | null;
  sentAt: string | null;
  customerName: string;
  bookingStartAt: string;
}

export interface Metrics {
  from: string;
  to: string;
  totals: {
    bookings: number;
    confirmed: number;
    pending: number;
    cancelled: number;
    cancelRate: number;
    revenueCents: number;
    pendingRevenueCents: number;
    occupancy: number;
    onlineShare: number;
  };
  daily: { date: string; bookings: number; cancelled: number; revenueCents: number; occupancy: number }[];
  byResource: { id: string; name: string; bookings: number; bookedMinutes: number; openMinutes: number; occupancy: number }[];
  heatmap: { weekday: number; hour: number; count: number }[];
  busiest: { weekday: number; hour: number; count: number } | null;
}
