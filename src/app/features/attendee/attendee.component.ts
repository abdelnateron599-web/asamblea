import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { DataService, VotingApiError, VotingQuestion } from '../../core/services/data.service';

interface PendingVote {
  requestId: string;
  optionId: string;
}

const CONTEXT_POLL_INTERVAL_MS = 15_000;
const CONTEXT_POLL_JITTER_MS = 3_000;

@Component({
  selector: 'app-attendee',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="min-h-screen bg-surface flex flex-col items-center justify-center" data-voter-flow="anonymous-cookie">
      <div *ngIf="!navigatorOnLine()" class="fixed top-4 left-4 right-4 z-20 mx-auto max-w-xl rounded-lg bg-amber-100 px-4 py-3 text-center text-sm text-amber-900 shadow" role="status" aria-live="polite">
        Sin conexión. El voto solo se registra al confirmarlo con el servidor.
      </div>

      <section *ngIf="!sessionReady() && isCheckingVote()" class="w-full max-w-md mx-4 rounded-xl bg-surface-container-lowest p-8 text-center shadow-lg" role="status" aria-live="polite">
        <span class="material-symbols-outlined mb-3 animate-spin text-3xl text-primary" aria-hidden="true">progress_activity</span>
        <h1 class="text-2xl font-headline-md font-bold text-on-surface">Conectando con la votación</h1>
        <p class="mt-2 text-on-surface-variant">Preparando esta sesión anónima…</p>
      </section>

      <section *ngIf="!sessionReady() && !isCheckingVote()" class="w-full max-w-md mx-4 rounded-xl bg-surface-container-lowest p-8 text-center shadow-lg">
        <h1 class="text-2xl font-headline-md font-bold text-on-surface">No se pudo abrir la votación</h1>
        <p class="mt-3 text-on-surface-variant" role="alert" aria-live="polite">{{ errorMsg() }}</p>
        <button *ngIf="assemblyId()" type="button" (click)="loadVoterContext()" [disabled]="isCheckingVote() || !navigatorOnLine() || retryAfterSeconds() > 0"
          class="mt-6 w-full rounded-xl bg-primary px-5 py-3 font-medium text-on-primary disabled:opacity-50">
          Reintentar
        </button>
      </section>

      <section *ngIf="sessionReady() && !assemblyClosed() && (!activeQuestion() || activeQuestion()?.estado === 'creada')"
        class="flex-1 flex flex-col items-center justify-center p-4 text-center animate-fade-in">
        <h1 class="text-headline-lg font-bold text-on-surface">Esperando votación</h1>
        <p class="mt-4 max-w-md text-body-lg text-on-surface-variant">
          La siguiente pregunta aparecerá aquí cuando comience.
        </p>
        <p *ngIf="errorMsg()" class="mt-4 text-sm text-error" role="status" aria-live="polite">{{ errorMsg() }}</p>
      </section>

      <section *ngIf="sessionReady() && assemblyClosed()" class="flex-1 flex flex-col items-center justify-center p-4 text-center animate-fade-in">
        <h1 class="text-headline-lg font-bold text-on-surface">La asamblea ha finalizado</h1>
        <p class="mt-4 max-w-md text-body-lg text-on-surface-variant">Ya no se reciben votos.</p>
      </section>

      <section *ngIf="sessionReady() && activeQuestion()?.estado === 'cerrada' && !assemblyClosed()"
        class="flex-1 flex flex-col items-center justify-center p-4 text-center animate-fade-in">
        <h1 class="text-headline-lg font-bold text-on-surface">Esta votación ha finalizado.</h1>
        <p class="mt-4 max-w-md text-body-lg text-on-surface-variant">La pantalla se actualizará automáticamente cuando comience otra pregunta.</p>
      </section>

      <section *ngIf="sessionReady() && activeQuestion()?.estado === 'activa' && hasVoted() && voteConfirmedThisSession()"
        class="flex-1 flex flex-col items-center justify-center p-4 text-center animate-fade-in">
        <span class="material-symbols-outlined mb-3 text-5xl text-secondary" aria-hidden="true">task_alt</span>
        <h1 class="text-display-lg font-bold text-on-surface">Tu voto se ha registrado correctamente.</h1>
      </section>

      <section *ngIf="sessionReady() && activeQuestion()?.estado === 'activa' && isPendingConfirmation()"
        class="flex-1 flex flex-col items-center justify-center p-4 text-center animate-fade-in">
        <h1 class="text-headline-lg font-bold text-on-surface">No pudimos confirmar tu voto. Intenta nuevamente.</h1>
        <p class="mt-4 max-w-md text-body-lg text-on-surface-variant">El mismo envío se volverá a intentar para evitar registrar otro voto.</p>
        <button type="button" (click)="submitVote(true)" [disabled]="isVoting() || !navigatorOnLine() || retryAfterSeconds() > 0"
          class="mt-6 w-full max-w-md rounded-xl bg-primary px-5 py-3 font-medium text-on-primary disabled:opacity-50">
          {{ isVoting() ? 'Enviando tu voto…' : 'Reintentar el mismo voto' }}
        </button>
      </section>

      <section *ngIf="sessionReady() && activeQuestion()?.estado === 'activa' && hasVoted() && !voteConfirmedThisSession() && !isPendingConfirmation()"
        class="flex-1 flex flex-col items-center justify-center p-4 text-center animate-fade-in">
        <h1 class="text-headline-lg font-bold text-on-surface">Ya participaste en esta votación.</h1>
        <p class="mt-4 max-w-md text-body-lg text-on-surface-variant">Puedes volver a participar cuando comience otra pregunta.</p>
      </section>

      <main *ngIf="sessionReady() && activeQuestion()?.estado === 'activa' && !hasVoted() && !isPendingConfirmation()"
        class="flex-1 flex flex-col items-center justify-center p-container-margin md:p-section-gap max-w-[1200px] mx-auto w-full relative animate-fade-in">
        <div class="w-full max-w-[600px] mx-auto flex flex-col gap-section-gap mt-12 md:mt-0">
          <div class="text-center flex flex-col gap-stack-md">
            <span class="font-label-md text-label-md text-primary uppercase tracking-widest">Pregunta de votación</span>
            <h1 class="font-headline-lg text-headline-lg text-on-surface md:text-[36px] text-[28px] leading-tight">
              {{ activeQuestion()?.enunciado }}
            </h1>
            <p class="font-body-lg text-body-lg text-on-surface-variant max-w-md mx-auto">Selecciona una opción y vota.</p>
          </div>

          <div class="flex flex-col gap-stack-md w-full">
            <button *ngFor="let opcion of activeQuestion()?.opciones"
              type="button" (click)="selectOption(opcion.id)"
              [disabled]="isVoting() || isPendingConfirmation()"
              [attr.aria-pressed]="selectedOptionId() === opcion.id"
              [ngClass]="getButtonClass(opcion.id)"
              class="relative w-full min-h-[80px] rounded-[15px] p-4 flex items-center justify-center border-2 text-on-surface outline-none transition-colors duration-200 focus-visible:ring-4 focus-visible:ring-primary-container">
              <span class="font-headline-md text-[24px] md:text-headline-md font-bold">
                {{ opcion.texto_opcion }}
              </span>
              <span *ngIf="selectedOptionId() === opcion.id" class="material-symbols-outlined absolute right-5 text-2xl text-primary" aria-hidden="true">check_circle</span>
            </button>
          </div>

          <div *ngIf="errorMsg()" role="alert" aria-live="polite" class="text-error text-sm text-center bg-error-container p-3 rounded-lg">
            {{ errorMsg() }}
          </div>
          <button type="button" (click)="submitVote()" [disabled]="!selectedOptionId() || isVoting() || !navigatorOnLine()"
            class="mt-2 w-full bg-primary text-on-primary px-6 py-4 rounded-2xl font-headline-md text-[20px] font-bold disabled:opacity-50 disabled:cursor-not-allowed hover:bg-primary-container hover:text-on-primary-container shadow-lg transition-all active:scale-95 flex justify-center items-center gap-2">
            <span *ngIf="isVoting()" class="material-symbols-outlined animate-spin" aria-hidden="true">progress_activity</span>
            {{ isVoting() ? 'Enviando tu voto…' : 'Votar' }}
          </button>
        </div>
      </main>
    </div>
  `,
})
export class AttendeeComponent implements OnInit {
  private readonly data = inject(DataService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  assemblyId = signal('');
  sessionReady = signal(false);
  activeQuestion = signal<VotingQuestion | null>(null);
  assemblyClosed = signal(false);
  isCheckingVote = signal(false);
  isVoting = signal(false);
  errorMsg = signal('');
  hasVoted = signal(false);
  voteConfirmedThisSession = signal(false);
  selectedOptionId = signal<string | null>(null);
  isPendingConfirmation = signal(false);
  navigatorOnLine = signal(typeof navigator === 'undefined' ? true : navigator.onLine);
  retryAfterSeconds = signal(0);

  private requestId: string | null = null;
  private lastQuestionId: string | null = null;
  private retryTimer: ReturnType<typeof setInterval> | null = null;
  private contextPollTimer: ReturnType<typeof setTimeout> | null = null;
  private contextRetryDelayMs = 0;

  constructor() {
    const updateOnlineState = () => {
      this.navigatorOnLine.set(navigator.onLine);
      if (navigator.onLine && document.visibilityState === 'visible' && this.sessionReady()) {
        this.contextRetryDelayMs = 0;
        void this.loadVoterContext();
      } else {
        this.stopContextPolling();
      }
    };
    const updateVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine && this.sessionReady()) {
        void this.loadVoterContext();
      } else {
        this.stopContextPolling();
      }
    };
    window.addEventListener('online', updateOnlineState);
    window.addEventListener('offline', updateOnlineState);
    document.addEventListener('visibilitychange', updateVisibility);
    this.destroyRef.onDestroy(() => {
      window.removeEventListener('online', updateOnlineState);
      window.removeEventListener('offline', updateOnlineState);
      document.removeEventListener('visibilitychange', updateVisibility);
      if (this.retryTimer) clearInterval(this.retryTimer);
      this.stopContextPolling();
    });
  }

  ngOnInit(): void {
    const subscription = this.route.queryParamMap.subscribe((params) => {
      const assemblyId = params.get('assembly')?.trim() || '';
      if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(assemblyId)) {
        this.errorMsg.set('Abre el enlace de la votación o escanea el código QR de la asamblea.');
        return;
      }
      if (this.assemblyId() === assemblyId && this.sessionReady()) return;
      this.assemblyId.set(assemblyId);
      this.sessionReady.set(false);
      void this.loadVoterContext();
    });
    this.destroyRef.onDestroy(() => subscription.unsubscribe());
  }

  async loadVoterContext(): Promise<void> {
    if (!this.assemblyId() || this.isCheckingVote() || this.retryAfterSeconds() > 0) return;
    this.stopContextPolling();
    this.isCheckingVote.set(true);
    this.errorMsg.set('');
    try {
      const context = await this.data.getVoterContext(this.assemblyId());
      if (context.status === 'assembly_closed') {
        this.assemblyClosed.set(true);
        this.activeQuestion.set(null);
        this.hasVoted.set(false);
        this.sessionReady.set(true);
        return;
      }
      if (context.status === 'rate_limited') {
        this.startRetryCooldown(context.retry_after_seconds ?? 60);
        throw new VotingApiError('rate_limited', 429, true);
      }
      if (context.status === 'assembly_not_found' || context.status === 'invalid_request') {
        throw new VotingApiError('invalid_assembly', 400, false);
      }

      this.contextRetryDelayMs = 0;
      this.assemblyClosed.set(false);
      this.sessionReady.set(true);
      this.activeQuestion.set(context.question ?? null);
      const questionId = context.question?.id ?? null;
      const questionChanged = questionId !== this.lastQuestionId;
      if (questionChanged) {
        this.selectedOptionId.set(null);
        this.requestId = null;
        this.isPendingConfirmation.set(false);
        this.voteConfirmedThisSession.set(false);
        this.lastQuestionId = questionId;
      }

      if (context.has_voted && context.question) {
        const pending = this.readPendingVote(context.question.id);
        if (pending) {
          this.requestId = pending.requestId;
          this.selectedOptionId.set(pending.optionId);
          this.isPendingConfirmation.set(true);
          this.hasVoted.set(false);
          await this.submitVote(true);
          return;
        }
      }

      this.hasVoted.set(Boolean(context.has_voted));
      if (context.has_voted) this.clearPendingVote(questionId);

      if (!context.question) {
        this.selectedOptionId.set(null);
        this.requestId = null;
        this.isPendingConfirmation.set(false);
        this.voteConfirmedThisSession.set(false);
      } else if (!context.has_voted && !questionChanged) {
        const pending = this.readPendingVote(context.question.id);
        if (pending) {
          this.requestId = pending.requestId;
          this.selectedOptionId.set(pending.optionId);
          this.isPendingConfirmation.set(true);
        }
      }
    } catch (error) {
      this.errorMsg.set(this.getErrorMessage(error));
      this.contextRetryDelayMs = Math.min(this.contextRetryDelayMs ? this.contextRetryDelayMs * 2 : 30_000, 60_000);
      this.contextRetryDelayMs = Math.max(this.contextRetryDelayMs, this.retryAfterSeconds() * 1_000);
      if (!this.sessionReady()) this.activeQuestion.set(null);
    } finally {
      this.isCheckingVote.set(false);
      this.scheduleContextPoll();
    }
  }

  selectOption(optionId: string): void {
    const allowed = this.activeQuestion()?.opciones.some((option) => option.id === optionId);
    if (!allowed || this.hasVoted() || this.isVoting() || this.isPendingConfirmation()) return;
    this.selectedOptionId.set(optionId);
    this.requestId = null;
  }

  async submitVote(retrySameRequest = false): Promise<void> {
    if (this.isVoting() || this.retryAfterSeconds() > 0 || (this.hasVoted() && !retrySameRequest)) return;
    const question = this.activeQuestion();
    const optionId = this.selectedOptionId();
    if (!question || question.estado !== 'activa' || !this.sessionReady() || !optionId) return;
    if (retrySameRequest && (!this.isPendingConfirmation() || !this.requestId)) return;

    this.isVoting.set(true);
    this.errorMsg.set('');
    this.requestId ??= crypto.randomUUID();
    this.savePendingVote(question.id, { requestId: this.requestId, optionId });

    try {
      const result = await this.data.castVote(question.id, optionId, this.requestId);
      switch (result.status) {
        case 'accepted':
        case 'already_confirmed':
          this.markVoteConfirmed(question.id);
          break;
        case 'already_voted':
          this.hasVoted.set(true);
          this.voteConfirmedThisSession.set(false);
          this.isPendingConfirmation.set(false);
          this.clearPendingVote(question.id);
          break;
        case 'session_required':
          this.isPendingConfirmation.set(false);
          this.clearPendingVote(question.id);
          this.errorMsg.set('No pudimos validar tu sesión. Vuelve a abrir el enlace de votación.');
          break;
        case 'voting_closed':
          this.activeQuestion.set({ ...question, estado: 'cerrada' });
          this.isPendingConfirmation.set(false);
          this.clearPendingVote(question.id);
          this.errorMsg.set('Esta votación ha finalizado.');
          break;
        case 'invalid_option':
          this.isPendingConfirmation.set(false);
          this.clearPendingVote(question.id);
          this.errorMsg.set('La opción seleccionada ya no está disponible. Actualiza la votación.');
          break;
        case 'rate_limited':
          this.isPendingConfirmation.set(true);
          this.startRetryCooldown(result.retry_after_seconds ?? 60);
          this.errorMsg.set('Espera un momento antes de volver a intentarlo.');
          break;
        default:
          this.isPendingConfirmation.set(true);
          this.errorMsg.set('No pudimos confirmar tu voto. Intenta nuevamente.');
      }
    } catch (error) {
      const retryable = error instanceof VotingApiError && error.retryable;
      this.isPendingConfirmation.set(retryable);
      this.errorMsg.set(error instanceof VotingApiError && error.code === 'voter_session_required'
        ? 'No pudimos validar tu sesión. Vuelve a abrir el enlace de votación.'
        : 'No pudimos confirmar tu voto. Intenta nuevamente.');
    } finally {
      this.isVoting.set(false);
    }
  }

  private markVoteConfirmed(questionId: string): void {
    this.hasVoted.set(true);
    this.voteConfirmedThisSession.set(true);
    this.isPendingConfirmation.set(false);
    this.clearPendingVote(questionId);
    this.errorMsg.set('');
  }

  private savePendingVote(questionId: string, vote: PendingVote): void {
    try {
      localStorage.setItem(this.pendingVoteKey(questionId), JSON.stringify(vote));
    } catch {
      // Server-side uniqueness still prevents a duplicate if storage is unavailable.
    }
  }

  private readPendingVote(questionId: string): PendingVote | null {
    try {
      const raw = localStorage.getItem(this.pendingVoteKey(questionId));
      if (!raw) return null;
      const value = JSON.parse(raw) as Partial<PendingVote>;
      if (!value.requestId || !value.optionId || !/^[\da-f-]{36}$/i.test(value.requestId)) return null;
      return { requestId: value.requestId, optionId: value.optionId };
    } catch {
      return null;
    }
  }

  private clearPendingVote(questionId: string | null): void {
    if (!questionId) return;
    try {
      localStorage.removeItem(this.pendingVoteKey(questionId));
    } catch {
      // Ignore unavailable browser storage.
    }
  }

  private pendingVoteKey(questionId: string): string {
    return `zathcor:pending-vote:${this.assemblyId()}:${questionId}`;
  }

  private startRetryCooldown(seconds: number): void {
    if (this.retryTimer) clearInterval(this.retryTimer);
    this.retryAfterSeconds.set(Math.max(1, Math.min(60, Math.ceil(seconds))));
    this.retryTimer = setInterval(() => {
      const remaining = this.retryAfterSeconds() - 1;
      this.retryAfterSeconds.set(Math.max(remaining, 0));
      if (remaining <= 0 && this.retryTimer) {
        clearInterval(this.retryTimer);
        this.retryTimer = null;
      }
    }, 1000);
  }

  private scheduleContextPoll(): void {
    this.stopContextPolling();
    if (!this.sessionReady() || this.assemblyClosed() || !this.assemblyId()
      || !navigator.onLine || document.visibilityState !== 'visible') return;
    const baseDelay = Math.max(CONTEXT_POLL_INTERVAL_MS, this.contextRetryDelayMs, this.retryAfterSeconds() * 1_000);
    const jitter = Math.floor(Math.random() * CONTEXT_POLL_JITTER_MS);
    this.contextPollTimer = setTimeout(() => {
      this.contextPollTimer = null;
      void this.loadVoterContext();
    }, baseDelay + jitter);
  }

  private stopContextPolling(): void {
    if (this.contextPollTimer) clearTimeout(this.contextPollTimer);
    this.contextPollTimer = null;
  }

  private getErrorMessage(error: unknown): string {
    if (error instanceof VotingApiError && error.code === 'rate_limited') {
      return 'Demasiadas consultas seguidas. Espera un momento y vuelve a intentarlo.';
    }
    if (error instanceof VotingApiError && error.code === 'invalid_assembly') {
      return 'No encontramos esta asamblea. Escanea el código QR correcto.';
    }
    return 'No se pudo consultar la votación. Revisa tu conexión e inténtalo de nuevo.';
  }

  getButtonClass(optionId: string): string {
    return this.selectedOptionId() === optionId
      ? 'bg-primary-fixed border-primary ring-2 ring-primary-container'
      : 'bg-surface-container-lowest border-outline-variant hover:bg-surface-container-low hover:border-primary';
  }
}
