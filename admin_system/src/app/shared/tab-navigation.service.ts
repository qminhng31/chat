import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

export type WorkspaceTab = '/dashboard' | '/inbox' | '/chatbot' | '/users';
interface TabHistory { entries: string[]; index: number; }

/** One history per sidebar section; discarded when the workspace is destroyed. */
@Injectable()
export class TabNavigationService {
  private readonly router = inject(Router);
  private readonly tabs = signal<Partial<Record<WorkspaceTab, TabHistory>>>({});
  readonly active = signal<WorkspaceTab>('/dashboard');
  readonly navigating = signal(false);
  private replay: { tab: WorkspaceTab; index: number; url: string } | null = null;
  private replaceEntry = false;
  private browserNavigation = false;
  readonly canGoBack = computed(() => !this.navigating() && (this.tabs()[this.active()]?.index ?? 0) > 0);
  readonly canGoForward = computed(() => {
    const history = this.tabs()[this.active()];
    return !this.navigating() && !!history && history.index < history.entries.length - 1;
  });

  constructor() {
    this.record(this.router.url);
    this.router.events.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe(event => {
      if (event instanceof NavigationStart) {
        this.replaceEntry = !!this.router.getCurrentNavigation()?.extras.replaceUrl;
        this.browserNavigation = event.navigationTrigger === 'popstate';
      }
      if (event instanceof NavigationEnd) this.record(event.urlAfterRedirects, this.replaceEntry, this.browserNavigation);
    });
  }
  private section(url: string): WorkspaceTab | null {
    const path = url.split(/[?#]/)[0];
    return (['/dashboard','/inbox','/chatbot','/users'] as WorkspaceTab[]).find(tab => path === tab || path.startsWith(tab + '/')) ?? null;
  }
  private record(url: string, replace = false, browserNavigation = false) {
    const tab = this.section(url);
    if (!tab) return;
    this.active.set(tab);
    this.tabs.update(tabs => {
      const history = tabs[tab] ?? { entries: [], index: -1 };
      if (this.replay?.tab === tab && this.replay.url === url) {
        return { ...tabs, [tab]: { ...history, index: this.replay.index } };
      }
      if (history.entries[history.index] === url) return tabs;
      if (browserNavigation) {
        const index = history.entries.lastIndexOf(url);
        if (index >= 0) return { ...tabs, [tab]: { ...history, index } };
      }
      if (replace && history.index >= 0) {
        const entries = [...history.entries]; entries[history.index] = url;
        return { ...tabs, [tab]: { ...history, entries } };
      }
      const entries = [...history.entries.slice(0, history.index + 1), url];
      return { ...tabs, [tab]: { entries, index: entries.length - 1 } };
    });
  }
  target(tab: WorkspaceTab) {
    const history = this.tabs()[tab];
    return this.router.parseUrl(history?.entries[history.index] ?? tab);
  }
  async move(delta: -1 | 1) {
    const tab = this.active(), history = this.tabs()[tab];
    if (this.navigating() || !history) return;
    const index = history.index + delta;
    if (index < 0 || index >= history.entries.length) return;
    this.replay = { tab, index, url: history.entries[index] };
    this.navigating.set(true);
    try { await this.router.navigateByUrl(this.replay.url); }
    finally { this.replay = null; this.navigating.set(false); }
  }
}
