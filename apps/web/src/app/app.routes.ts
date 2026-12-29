import type { Routes } from '@angular/router';
import { authGuard } from './core/auth/auth.guard';

export const routes: Routes = [
  { path: '', title: 'Turnero', loadComponent: () => import('./features/home/pages/home-page/home-page').then((m) => m.HomePage) },
  { path: 'b/:slug', title: 'Reservar turno', loadComponent: () => import('./features/booking/pages/booking-page/booking-page').then((m) => m.BookingPage) },
  { path: 'manage/:token', title: 'Mi turno', loadComponent: () => import('./features/booking/pages/manage-page/manage-page').then((m) => m.ManagePage) },
  { path: 'pago-simulado/:id', title: 'Pagar seña', loadComponent: () => import('./features/booking/pages/mock-checkout-page/mock-checkout-page').then((m) => m.MockCheckoutPage) },
  { path: 'registro', title: 'Sumá tu negocio', loadComponent: () => import('./features/admin/pages/register-page/register-page').then((m) => m.RegisterPage) },
  { path: 'admin/login', title: 'Ingresar', loadComponent: () => import('./features/admin/pages/login-page/login-page').then((m) => m.LoginPage) },
  {
    path: 'admin',
    canActivate: [authGuard],
    loadComponent: () => import('./features/admin/pages/admin-shell/admin-shell').then((m) => m.AdminShell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'calendar' },
      { path: 'calendar', title: 'Calendario', loadComponent: () => import('./features/admin/pages/calendar-page/calendar-page').then((m) => m.CalendarPage) },
      { path: 'bookings', title: 'Reservas', loadComponent: () => import('./features/admin/pages/bookings-page/bookings-page').then((m) => m.BookingsPage) },
      { path: 'resources', title: 'Recursos', loadComponent: () => import('./features/admin/pages/resources-page/resources-page').then((m) => m.ResourcesPage) },
      { path: 'metrics', title: 'Métricas', loadComponent: () => import('./features/admin/pages/metrics-page/metrics-page').then((m) => m.MetricsPage) },
      { path: 'settings', title: 'Ajustes', loadComponent: () => import('./features/admin/pages/settings-page/settings-page').then((m) => m.SettingsPage) },
      { path: 'notifications', title: 'Notificaciones', loadComponent: () => import('./features/admin/pages/notifications-page/notifications-page').then((m) => m.NotificationsPage) },
    ],
  },
  { path: '**', title: 'No encontrado', loadComponent: () => import('./features/home/pages/not-found-page/not-found-page').then((m) => m.NotFoundPage) },
];
