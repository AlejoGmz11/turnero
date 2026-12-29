import { DOCUMENT } from '@angular/common';
import { Injectable, computed, effect, inject, signal } from '@angular/core';

export type Theme = 'light' | 'dark';
const KEY = 'turnero.theme';

/**
 * Tema claro/oscuro. Sin elección guardada sigue al sistema operativo (y cambia en vivo si el
 * usuario lo cambia ahí); cuando alguien toca el botón, su elección queda en localStorage.
 * El tema se aplica como `data-theme` en <html>: todo el CSS lee variables de ese atributo.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly doc = inject(DOCUMENT);
  private readonly media = this.doc.defaultView?.matchMedia('(prefers-color-scheme: light)');

  private readonly system = signal<Theme>(this.media?.matches ? 'light' : 'dark');
  private readonly chosen = signal<Theme | null>(readStored());

  readonly theme = computed<Theme>(() => this.chosen() ?? this.system());

  constructor() {
    this.media?.addEventListener('change', (e) => this.system.set(e.matches ? 'light' : 'dark'));
    effect(() => {
      const t = this.theme();
      this.doc.documentElement.dataset['theme'] = t;
      this.doc.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'light' ? '#f3f6fb' : '#000814');
    });
  }

  toggle(): void {
    const next: Theme = this.theme() === 'light' ? 'dark' : 'light';
    this.chosen.set(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* modo privado sin storage: el tema vale solo para esta pestaña */
    }
  }
}

function readStored(): Theme | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}
