import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { AdminResource, AdminService, AvailabilityRule, Block, Booking } from '../models/api.models';

export interface CustomerInput {
  name: string;
  email?: string;
  phone?: string;
}

export interface NewBookingInput {
  resourceId: string;
  serviceId: string;
  startAt: string;
  customer: CustomerInput;
  notes?: string;
}

/**
 * Operaciones de ESCRITURA (POST/PUT/PATCH/DELETE) sobre la API. Las lecturas se hacen con
 * `httpResource` en cada pantalla, que ya trae loading/error como signals.
 */
@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);

  // ── Público ──────────────────────────────────────────────
  createPublicBooking(slug: string, body: NewBookingInput, idempotencyKey: string): Promise<{ booking: Booking; replayed: boolean }> {
    return firstValueFrom(
      this.http.post<{ booking: Booking; replayed: boolean }>(`/api/public/${slug}/bookings`, body, {
        headers: new HttpHeaders({ 'Idempotency-Key': idempotencyKey }),
      }),
    );
  }

  joinWaitlist(slug: string, body: { serviceId: string; date: string; resourceId?: string; customer: CustomerInput }): Promise<{ id: string; date: string }> {
    return firstValueFrom(this.http.post<{ id: string; date: string }>(`/api/public/${slug}/waitlist`, body));
  }

  /** Reintentar el pago de la seña: devuelve adónde mandar al cliente. */
  payByToken(token: string): Promise<{ checkoutUrl: string; dueAt: string }> {
    return firstValueFrom(this.http.post<{ checkoutUrl: string; dueAt: string }>(`/api/public/manage/${token}/pay`, {}));
  }

  approveMockPayment(bookingId: string, ref: string): Promise<{ outcome: string }> {
    return firstValueFrom(this.http.post<{ outcome: string }>(`/api/payments/mock/${bookingId}/approve`, { ref }));
  }

  cancelByToken(token: string): Promise<{ booking: Booking }> {
    return firstValueFrom(this.http.post<{ booking: Booking }>(`/api/public/manage/${token}/cancel`, {}));
  }

  rescheduleByToken(token: string, startAt: string): Promise<{ booking: Booking }> {
    return firstValueFrom(this.http.post<{ booking: Booking }>(`/api/public/manage/${token}/reschedule`, { startAt }));
  }

  // ── Panel: turnos ────────────────────────────────────────
  createManualBooking(body: NewBookingInput): Promise<{ booking: Booking }> {
    return firstValueFrom(this.http.post<{ booking: Booking }>('/api/admin/bookings', body));
  }

  /** Turno fijo semanal: crea las semanas libres y devuelve también las que se saltearon. */
  createSeries(body: NewBookingInput & { weeks: number }): Promise<{ seriesId: string; created: Booking[]; skipped: { startAt: string; code: string; message: string }[] }> {
    return firstValueFrom(this.http.post<{ seriesId: string; created: Booking[]; skipped: { startAt: string; code: string; message: string }[] }>('/api/admin/bookings/series', body));
  }

  cancelSeries(id: string): Promise<{ cancelled: number }> {
    return firstValueFrom(this.http.post<{ cancelled: number }>(`/api/admin/bookings/series/${id}/cancel`, {}));
  }

  confirmBooking(id: string): Promise<{ booking: Booking }> {
    return firstValueFrom(this.http.post<{ booking: Booking }>(`/api/admin/bookings/${id}/confirm`, {}));
  }

  cancelBooking(id: string): Promise<{ booking: Booking }> {
    return firstValueFrom(this.http.post<{ booking: Booking }>(`/api/admin/bookings/${id}/cancel`, {}));
  }

  rescheduleBooking(id: string, startAt: string): Promise<{ booking: Booking }> {
    return firstValueFrom(this.http.post<{ booking: Booking }>(`/api/admin/bookings/${id}/reschedule`, { startAt }));
  }

  // ── Panel: recursos, servicios, franjas y bloqueos ───────
  createResource(body: { name: string; description?: string; serviceIds: string[] }): Promise<{ resource: AdminResource }> {
    return firstValueFrom(this.http.post<{ resource: AdminResource }>('/api/admin/resources', body));
  }

  updateResource(id: string, patch: Partial<Pick<AdminResource, 'name' | 'description' | 'active' | 'serviceIds'>>): Promise<{ resource: AdminResource }> {
    return firstValueFrom(this.http.patch<{ resource: AdminResource }>(`/api/admin/resources/${id}`, patch));
  }

  replaceRules(resourceId: string, rules: AvailabilityRule[]): Promise<{ rules: AvailabilityRule[] }> {
    return firstValueFrom(this.http.put<{ rules: AvailabilityRule[] }>(`/api/admin/resources/${resourceId}/availability`, { rules }));
  }

  createService(body: { name: string; durationMinutes: number; priceCents: number }): Promise<{ service: AdminService }> {
    return firstValueFrom(this.http.post<{ service: AdminService }>('/api/admin/services', body));
  }

  updateService(id: string, patch: Partial<Pick<AdminService, 'name' | 'durationMinutes' | 'priceCents' | 'depositCents' | 'active'>>): Promise<{ service: AdminService }> {
    return firstValueFrom(this.http.patch<{ service: AdminService }>(`/api/admin/services/${id}`, patch));
  }

  createBlock(body: { resourceId: string; startAt: string; endAt: string; reason?: string }): Promise<{ block: Block }> {
    return firstValueFrom(this.http.post<{ block: Block }>('/api/admin/blocks', body));
  }

  deleteBlock(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/admin/blocks/${id}`));
  }

  // ── Panel: notificaciones ────────────────────────────────
  retryNotification(id: string): Promise<unknown> {
    return firstValueFrom(this.http.post(`/api/admin/notifications/${id}/retry`, {}));
  }

  runWorker(): Promise<{ summary: { sent: number; failed: number; skipped: number } }> {
    return firstValueFrom(this.http.post<{ summary: { sent: number; failed: number; skipped: number } }>('/api/admin/notifications/run', {}));
  }
}
