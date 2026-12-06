import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import * as QRCode from 'qrcode';
import { DataService, TallySnapshot } from '../../core/services/data.service';
import { environment } from '../../../environments/environment';

@Component({
  selector: 'app-display',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="min-h-screen bg-surface-bright mesh-bg flex flex-col font-body-md text-body-md text-on-surface antialiased overflow-hidden">
      <div *ngIf="snapshotStale()" class="px-4 py-2 text-center bg-error-container text-error text-sm font-semibold" role="status" aria-live="polite">
        {{ refreshError() || 'Datos desactualizados' }}
      </div>
      <div *ngIf="!assemblyId()" class="flex-1 flex flex-col items-center justify-center p-8">
        <div class="bg-surface-container-lowest p-8 rounded-xl w-full max-w-md border border-outline-variant shadow-lg text-center">
          <div class="w-20 h-20 bg-primary-fixed text-primary rounded-full flex items-center justify-center mx-auto mb-6">
            <span class="material-symbols-outlined text-4xl">cast</span>
          </div>
          <h2 class="text-2xl font-headline-md font-bold text-on-surface mb-2">Proyector de Asamblea</h2>
          <p class="text-on-surface-variant font-body-md mb-6">Ingresa el ID de la asamblea para ver el estado y el resumen agregado.</p>
          <input #idInput type="text" autocomplete="off" spellcheck="false"
            class="w-full px-4 py-3 bg-surface border border-outline-variant rounded-lg text-on-surface focus:ring-primary focus:border-primary mb-4 text-center uppercase tracking-widest"
            placeholder="UUID de la asamblea" aria-label="ID de la asamblea">
          <button type="button" (click)="loadAssembly(idInput.value)"
            class="w-full bg-primary hover:bg-primary-container text-on-primary py-3 rounded-lg font-label-md font-medium transition-colors">
            Conectar pantalla
          </button>
          <p *ngIf="refreshError()" role="alert" class="mt-4 text-error text-sm">{{ refreshError() }}</p>
        </div>
      </div>

      <div *ngIf="assemblyId()" class="flex-1 flex flex-col h-full w-full">
        <div *ngIf="!activeQuestion()" class="flex-1 flex flex-col items-center justify-center text-center px-section-gap slide-up-fade">
          <img *ngIf="qrCodeDataUrl()" [src]="qrCodeDataUrl()" alt="Código QR para abrir la votación"
            class="w-48 h-48 md:w-64 md:h-64 rounded-2xl shadow-xl mb-8 p-4 bg-white">
          <span *ngIf="!qrCodeDataUrl()" class="material-symbols-outlined text-8xl text-outline-variant mb-8 animate-pulse">hourglass_top</span>
          <h1 class="font-display-md text-[32px] md:text-[48px] font-bold text-on-surface leading-tight">Esperando votación…</h1>
          <p class="font-body-md md:font-body-lg text-on-surface-variant mt-4 max-w-lg mx-auto">
            La pantalla se actualiza automáticamente cada dos segundos, incluso antes de que comience la siguiente pregunta.
          </p>
        </div>

        <main *ngIf="activeQuestion()" class="flex-1 flex flex-col justify-start items-center px-section-gap w-full max-w-[1400px] mx-auto pb-section-gap pt-12 md:pt-16 slide-up-fade">
          <div class="w-full max-w-5xl text-center mb-8">
            <span class="font-label-md text-label-md text-primary uppercase tracking-widest mb-stack-md block">Pregunta de votación</span>
            <h1 class="font-display-lg text-display-lg text-on-surface leading-tight text-balance">{{ activeQuestion()?.enunciado }}</h1>
          </div>

          <div *ngIf="activeQuestion()?.estado === 'activa'" class="w-full flex flex-col items-center justify-center animate-fade-in my-8">
            <span class="font-label-md text-[18px] text-on-surface-variant uppercase tracking-[0.2em] mb-4">Participación registrada</span>
            <span class="font-display-lg text-[180px] md:text-[240px] text-on-surface leading-none font-bold mb-4"
              style="text-shadow: 0 0 40px rgba(29, 78, 216, 0.15);">{{ displayVotes() }}</span>
            <div class="flex items-center gap-3">
              <span class="w-3 h-3 rounded-full bg-error pulse-indicator shadow-[0_0_8px_rgba(186,26,26,0.6)]"></span>
              <span class="font-body-lg text-body-lg text-on-surface-variant">La votación está en curso</span>
            </div>
            <span *ngIf="eligibleCount() > 0; else noEligibleCodes" class="mt-3 text-sm text-on-surface-variant">
              {{ totalVotes() }} de {{ eligibleCount() }} códigos habilitados · {{ participationPercentage() | number:'1.0-1' }}%
            </span>
            <ng-template #noEligibleCodes>
              <span class="mt-3 text-sm text-on-surface-variant">No hay códigos de cuatro cifras habilitados</span>
            </ng-template>
          </div>

          <div *ngIf="activeQuestion()?.estado === 'cerrada'" class="w-full text-center mb-section-gap animate-fade-in">
            <span class="font-label-md text-label-md text-on-surface-variant mb-base block">Total de votos registrados</span>
            <span class="font-display-lg text-[120px] md:text-[180px] text-primary leading-none font-bold block">{{ displayVotes() }}</span>
          </div>
          <div *ngIf="activeQuestion()?.estado === 'cerrada'" class="w-full max-w-5xl flex flex-col gap-stack-lg animate-fade-in">
            <div *ngFor="let opcion of activeQuestion()?.opciones; let i = index" class="w-full group mt-stack-md">
              <div class="flex justify-between items-end mb-stack-sm px-2">
                <h2 class="font-headline-lg text-headline-lg text-on-surface flex items-center gap-stack-sm">
                  <span class="material-symbols-outlined" [ngClass]="getIconColor(i)" style="font-variation-settings: 'FILL' 1;">{{ getIconName(i) }}</span>
                  {{ opcion.texto_opcion }}
                </h2>
                <div class="text-right">
                  <span class="font-headline-lg text-headline-lg text-on-surface">{{ getOptionCount(opcion.id) }} votos</span>
                  <span class="font-headline-md text-headline-md text-on-surface-variant ml-2">{{ getOptionPercentage(opcion.id) | number:'1.0-1' }}%</span>
                </div>
              </div>
              <div class="h-16 w-full bg-surface-variant rounded-full overflow-hidden shadow-inner">
                <div class="h-full bg-primary rounded-full progress-bar-fill"
                  [style.width.%]="getOptionPercentage(opcion.id) || 0" [ngClass]="getOpacityClass(i)"></div>
              </div>
            </div>
          </div>

          <div *ngIf="activeQuestion()?.estado === 'activa' && snapshot()?.show_results_while_open"
            class="w-full max-w-5xl flex flex-col gap-stack-lg animate-fade-in" aria-live="polite">
            <h2 class="font-headline-md text-headline-md text-on-surface text-center">Resultados en vivo</h2>
            <div *ngFor="let opcion of activeQuestion()?.opciones; let i = index" class="w-full group mt-stack-md">
              <div class="flex justify-between items-end mb-stack-sm px-2">
                <h3 class="font-headline-lg text-headline-lg text-on-surface flex items-center gap-stack-sm">
                  <span class="material-symbols-outlined" [ngClass]="getIconColor(i)" style="font-variation-settings: 'FILL' 1;">{{ getIconName(i) }}</span>
                  {{ opcion.texto_opcion }}
                </h3>
                <div class="text-right">
                  <span class="font-headline-lg text-headline-lg text-on-surface">{{ getOptionCount(opcion.id) }} votos</span>
                  <span class="font-headline-md text-headline-md text-on-surface-variant ml-2">{{ getOptionPercentage(opcion.id) | number:'1.0-1' }}%</span>
                </div>
              </div>
              <div class="h-12 w-full bg-surface-variant rounded-full overflow-hidden shadow-inner">
                <div class="h-full bg-primary rounded-full progress-bar-fill"
                  [style.width.%]="getOptionPercentage(opcion.id) || 0" [ngClass]="getOpacityClass(i)"></div>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  `,
})
export class DisplayComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly data = inject(DataService);
  private readonly destroyRef = inject(DestroyRef);
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlight = false;

  assemblyId = signal<string | null>(null);
  snapshot = signal<TallySnapshot | null>(null);
  activeQuestion = computed(() => this.snapshot()?.question ?? null);
  totalVotes = computed(() => this.snapshot()?.total_votes ?? 0);
  eligibleCount = computed(() => this.snapshot()?.eligible_count ?? 0);
  results = computed(() => this.snapshot()?.results ?? []);
  displayVotes = signal<number>(0);
  qrCodeDataUrl = signal('');
  snapshotStale = signal(false);
  refreshError = signal('');
  readonly pollIntervalMs = environment.summaryPollIntervalMs;
  private retryDelayMs = 0;

  constructor() {
    effect(() => {
      const target = this.totalVotes();
      untracked(() => this.animateVotes(target));
    });

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && this.assemblyId()) {
        void this.refreshSnapshot();
      } else if (document.visibilityState !== 'visible') {
        this.stopPolling();
      }
    };
    const onOnline = () => {
      if (this.assemblyId()) void this.refreshSnapshot();
    };
    const onOffline = () => {
      this.stopPolling();
      this.snapshotStale.set(true);
      this.refreshError.set('Sin conexión. La pantalla conserva el último dato confirmado.');
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    this.destroyRef.onDestroy(() => {
      this.stopPolling();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    });
  }

  ngOnInit(): void {
    this.route.queryParams.subscribe((params) => {
      const id = params['assembly'];
      if (id) void this.loadAssembly(id);
    });
  }

  async loadAssembly(id: string): Promise<void> {
    const normalizedId = id.trim();
    if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(normalizedId)) {
      this.refreshError.set('El ID de la asamblea no tiene un formato válido.');
      return;
    }
    this.stopPolling();
    this.assemblyId.set(normalizedId);
    this.snapshot.set(null);
    this.snapshotStale.set(false);
    this.refreshError.set('');
    this.retryDelayMs = 0;
    await this.generateQR();
    await this.refreshSnapshot();
  }

  async refreshSnapshot(): Promise<void> {
    const assemblyId = this.assemblyId();
    if (!assemblyId || this.inFlight) return;
    this.stopPolling();
    this.inFlight = true;

    try {
      const snapshot = await this.data.getAssemblySnapshot(assemblyId);
      this.snapshot.set(snapshot);
      this.snapshotStale.set(false);
      this.refreshError.set('');
      this.retryDelayMs = 0;
    } catch {
      this.snapshotStale.set(true);
      this.refreshError.set('No se pudo conectar. La pantalla conserva el último dato confirmado.');
      this.retryDelayMs = this.retryDelayMs
        ? Math.min(this.retryDelayMs * 2, 30_000)
        : Math.max(this.pollIntervalMs, 5_000);
    } finally {
      this.inFlight = false;
      this.scheduleNextPoll(this.retryDelayMs || this.pollIntervalMs);
    }
  }
  animateVotes(target: number): void {
    const start = this.displayVotes();
    const difference = target - start;
    if (difference === 0) return;
    const duration = 800;
    const startTime = performance.now();
    const step = (currentTime: number) => {
      const progress = Math.min((currentTime - startTime) / duration, 1);
      const easeOut = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      this.displayVotes.set(Math.floor(start + difference * easeOut));
      if (progress < 1) requestAnimationFrame(step);
      else this.displayVotes.set(target);
    };
    requestAnimationFrame(step);
  }

  private scheduleNextPoll(delay = this.pollIntervalMs): void {
    this.stopPolling();
    if (!navigator.onLine || document.visibilityState !== 'visible' || !this.assemblyId()) return;
    this.pollTimer = setTimeout(() => void this.refreshSnapshot(), delay);
  }

  private stopPolling(): void {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  private async generateQR(): Promise<void> {
    try {
      const url = new URL('/attendee', window.location.origin).toString();
      this.qrCodeDataUrl.set(await QRCode.toDataURL(url, {
        width: 400,
        margin: 2,
        color: { dark: '#001b3d', light: '#ffffff' },
      }));
    } catch {
      this.qrCodeDataUrl.set('');
    }
  }

  participationPercentage(): number {
    const eligible = this.eligibleCount();
    return eligible > 0 ? Math.min(100, (this.totalVotes() / eligible) * 100) : 0;
  }

  getOptionCount(optionId: string): number {
    return this.results().find((result) => result.optionId === optionId)?.count ?? 0;
  }

  getOptionPercentage(optionId: string): number {
    const total = this.totalVotes();
    return total > 0 ? (this.getOptionCount(optionId) / total) * 100 : 0;
  }

  getIconName(index: number): string {
    if (index === 0) return 'check_circle';
    if (index === 1) return 'cancel';
    return 'do_not_disturb_on';
  }

  getIconColor(index: number): string {
    if (index === 0) return 'text-secondary';
    if (index === 1) return 'text-error';
    return 'text-outline';
  }

  getOpacityClass(index: number): string {
    return index < 2 ? '' : 'opacity-60';
  }
}
