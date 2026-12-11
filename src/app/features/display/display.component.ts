import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import * as QRCode from 'qrcode';
import { DataService, TallySnapshot } from '../../core/services/data.service';
import { getVotingOptionKind } from '../../core/utils/voting-options';
import { environment } from '../../../environments/environment';

@Component({
  selector: 'app-display',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="min-h-screen bg-surface-bright mesh-bg flex flex-col font-body-md text-body-md text-on-surface antialiased overflow-x-hidden">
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

        <main *ngIf="activeQuestion()" class="flex-1 w-full"
          [ngClass]="activeQuestion()?.estado === 'cerrada'
            ? 'flex min-h-0 flex-col'
            : 'flex flex-col justify-start items-center px-section-gap max-w-[1400px] mx-auto pb-section-gap pt-12 md:pt-16 slide-up-fade'">
          <div *ngIf="activeQuestion()?.estado === 'activa'" class="w-full max-w-5xl text-center mb-8">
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
          </div>

          <section *ngIf="activeQuestion()?.estado === 'cerrada' && activeQuestion() as finalQuestion"
            class="flex-1 w-full max-w-[1680px] mx-auto flex flex-col gap-4 lg:gap-5 px-4 sm:px-8 lg:px-12 py-4 sm:py-5 lg:py-6"
            aria-labelledby="final-question-title">
            <header class="w-full max-w-[1500px] mx-auto grid grid-cols-1 place-items-center gap-2 text-center sm:grid-cols-[minmax(0,1fr)_minmax(0,4fr)_minmax(0,1fr)] sm:gap-3">
              <div class="w-full max-w-5xl text-center sm:col-start-2">
                <span class="font-label-md text-label-md text-primary uppercase tracking-widest mb-2 block">Resultados finales</span>
                <h1 id="final-question-title" class="font-display-lg font-semibold text-on-surface text-[clamp(1.85rem,3.2vw,3.4rem)] leading-tight text-balance">
                  {{ finalQuestion.enunciado }}
                </h1>
              </div>
              <span class="inline-flex shrink-0 items-center gap-2 rounded-full bg-surface-container-low px-4 py-2 text-label-md text-on-surface-variant sm:col-start-3 sm:row-start-1 sm:justify-self-end">
                <span class="h-2.5 w-2.5 rounded-full bg-outline" aria-hidden="true"></span>
                Votación finalizada
              </span>
            </header>

            <div class="flex-1 min-h-0 w-full max-w-[1500px] mx-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] items-center gap-5 lg:gap-10 xl:gap-14">
              <figure class="flex w-full items-center justify-center" [attr.aria-label]="'Distribución de ' + totalVotes() + ' votos'">
                <div class="relative w-[min(76vw,640px)] max-w-[62vh] aspect-square final-results-donut">
                  <svg class="block h-full w-full overflow-visible" viewBox="0 0 480 480" role="img"
                    [attr.aria-label]="'Gráfico de dona de los resultados de ' + totalVotes() + ' votos'">
                    <circle cx="240" cy="240" r="175" fill="none" stroke="#e5e7eb" stroke-width="84"></circle>
                    <g transform="rotate(-90 240 240)">
                      <circle *ngFor="let segment of donutSegments(); trackBy: trackByFinalResult"
                        cx="240" cy="240" r="175" fill="none" [attr.stroke]="segment.color" stroke-width="84"
                        [attr.stroke-dasharray]="segment.arcLength + ' ' + donutCircumference"
                        [attr.stroke-dashoffset]="segment.dashOffset"></circle>
                    </g>
                    <text *ngFor="let segment of donutSegments(); trackBy: trackByFinalResult"
                      [attr.x]="segment.labelX" [attr.y]="segment.labelY" text-anchor="middle" dominant-baseline="middle"
                      fill="#ffffff" font-size="19" font-weight="700" class="tabular-nums">
                      <ng-container *ngIf="segment.percentage >= 8">{{ segment.percentage | number:'1.0-1' }}%</ng-container>
                    </text>
                  </svg>
                  <div class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span class="font-display-lg font-bold text-on-surface text-[clamp(3.5rem,7vw,6rem)] leading-none tabular-nums">{{ totalVotes() }}</span>
                    <span class="mt-2 font-label-md text-label-md text-on-surface-variant">Total de votos</span>
                  </div>
                </div>
                <figcaption class="sr-only">Distribución porcentual de los votos válidos registrados.</figcaption>
              </figure>

              <div class="w-full max-w-2xl mx-auto flex flex-col gap-5 sm:gap-6" role="list" aria-label="Desglose de resultados">
                <div *ngFor="let result of finalResults(); trackBy: trackByFinalResult" class="w-full" role="listitem">
                  <div class="mb-2.5 flex items-center justify-between gap-4">
                    <div class="flex min-w-0 items-center gap-3">
                      <span class="h-4 w-4 shrink-0 rounded-full" [style.backgroundColor]="result.color" aria-hidden="true"></span>
                      <div class="min-w-0">
                        <h2 class="font-headline-md font-semibold text-on-surface text-[clamp(1.35rem,2.1vw,2rem)] leading-tight">{{ result.texto_opcion }}</h2>
                        <span class="mt-1 block font-body-md text-body-md text-on-surface-variant tabular-nums">
                          {{ result.count }} {{ getVoteNoun(result.count) }}
                        </span>
                      </div>
                    </div>
                    <span class="shrink-0 font-voting-number font-bold text-on-surface text-[clamp(1.75rem,3vw,2.5rem)] leading-none tabular-nums">
                      {{ result.percentage | number:'1.0-1' }}%
                    </span>
                  </div>
                  <div class="h-3.5 sm:h-4 w-full overflow-hidden rounded-full bg-[#d1d5db]"
                    role="progressbar" [attr.aria-label]="result.texto_opcion + ': ' + result.count + ' ' + getVoteNoun(result.count)"
                    aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="result.percentage">
                    <div class="final-results-bar h-full rounded-full"
                      [style.width.%]="result.percentage" [style.backgroundColor]="result.color"></div>
                  </div>
                </div>
              </div>
            </div>
          </section>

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
  styles: [`
    .final-results-donut { animation: final-results-enter 560ms cubic-bezier(.2,.7,.2,1) both; }
    .final-results-bar { transform-origin: left center; animation: final-results-fill 680ms cubic-bezier(.2,.7,.2,1) both; }
    @keyframes final-results-enter {
      from { opacity: 0; transform: scale(.96); }
      to { opacity: 1; transform: scale(1); }
    }
    @keyframes final-results-fill {
      from { transform: scaleX(0); }
      to { transform: scaleX(1); }
    }
    @media (prefers-reduced-motion: reduce) {
      .final-results-donut, .final-results-bar { animation: none; }
    }
  `],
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
  results = computed(() => this.snapshot()?.results ?? []);
  finalResults = computed(() => {
    const total = this.totalVotes();
    return (this.activeQuestion()?.opciones ?? []).map((option) => {
      const count = this.getOptionCount(option.id);
      return {
        ...option,
        count,
        percentage: total > 0 ? Math.min(100, count / total * 100) : 0,
        color: this.getFinalResultColor(option.texto_opcion),
      };
    });
  });
  readonly donutCircumference = 2 * Math.PI * 175;
  donutSegments = computed(() => {
    const results = this.finalResults();
    const nonzeroSegments = results.filter((result) => result.percentage > 0);
    const smallestArcLength = nonzeroSegments.length
      ? Math.min(...nonzeroSegments.map((result) => this.donutCircumference * result.percentage / 100))
      : 0;
    const segmentGap = nonzeroSegments.length > 1 ? Math.min(8, smallestArcLength / 2) : 0;
    let offset = 0;
    return results.map((result) => {
      const fullArcLength = this.donutCircumference * result.percentage / 100;
      const arcLength = fullArcLength > 0 ? fullArcLength - segmentGap : 0;
      const midpointAngle = ((offset + arcLength / 2) / this.donutCircumference) * Math.PI * 2 - Math.PI / 2;
      const segment = {
        ...result,
        arcLength,
        dashOffset: -offset,
        labelX: 240 + Math.cos(midpointAngle) * 175,
        labelY: 240 + Math.sin(midpointAngle) * 175,
      };
      offset += fullArcLength;
      return segment;
    });
  });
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
      const url = new URL('/attendee', window.location.origin);
      url.searchParams.set('assembly', this.assemblyId() || '');
      this.qrCodeDataUrl.set(await QRCode.toDataURL(url.toString(), {
        width: 400,
        margin: 2,
        color: { dark: '#001b3d', light: '#ffffff' },
      }));
    } catch {
      this.qrCodeDataUrl.set('');
    }
  }

  getOptionCount(optionId: string): number {
    return this.results().find((result) => result.optionId === optionId)?.count ?? 0;
  }

  getVoteNoun(count: number): string {
    return count === 1 ? 'voto' : 'votos';
  }

  getOptionPercentage(optionId: string): number {
    const total = this.totalVotes();
    return total > 0 ? (this.getOptionCount(optionId) / total) * 100 : 0;
  }

  getFinalResultColor(label: string): string {
    switch (getVotingOptionKind(label)) {
      case 'favor': return '#15803d';
      case 'against': return '#dc2626';
      case 'abstention': return '#6b7280';
      default: return '#64748b';
    }
  }

  trackByFinalResult(_index: number, result: { id: string }): string {
    return result.id;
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
