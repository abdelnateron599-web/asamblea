import { CommonModule } from '@angular/common';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DataService, VotingApiError, VotingQuestion } from '../../core/services/data.service';

@Component({
  selector: 'app-attendee',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="min-h-screen bg-surface flex flex-col items-center justify-center">
      <div *ngIf="!navigatorOnLine()" class="fixed top-4 left-4 right-4 z-20 mx-auto max-w-xl rounded-lg bg-amber-100 px-4 py-3 text-center text-sm text-amber-900 shadow" role="status" aria-live="polite">
        Sin conexión. El voto solo se registra al confirmarlo con el servidor.
      </div>
      <div *ngIf="!tokenData()" class="w-full max-w-md bg-surface-container-lowest rounded-xl shadow-lg p-8 mx-4">
        <div class="text-center mb-8">
          <h1 class="text-2xl font-headline-md font-bold text-on-surface">Bienvenido</h1>
          <p class="text-on-surface-variant font-body-md mt-2">Ingresa tu código de acceso para participar</p>
        </div>
        <form (ngSubmit)="login()" class="space-y-6">
          <div>
            <label for="accessCode" class="block text-sm font-label-md text-on-surface-variant">Código de acceso</label>
            <input id="accessCode" name="accessCode" type="text" [(ngModel)]="accessCode"
              required minlength="12" maxlength="32" autocomplete="off" autocapitalize="characters"
              spellcheck="false" aria-describedby="access-code-help"
              class="mt-1 block w-full px-4 py-3 bg-surface border border-outline-variant rounded-lg focus:ring-primary focus:border-primary uppercase tracking-widest text-center text-xl text-on-surface"
              placeholder="Ingresa tu código">
            <p id="access-code-help" class="text-xs text-on-surface-variant mt-2">El código no se guarda en este dispositivo.</p>
          </div>
          <div *ngIf="errorMsg()" role="alert" aria-live="polite" class="text-error text-sm text-center font-medium bg-error-container p-3 rounded-lg">
            {{ errorMsg() }}
          </div>
          <button type="submit" [disabled]="isLoading() || !accessCode.trim()"
            class="w-full flex justify-center items-center py-3 px-4 border border-transparent rounded-lg shadow-sm text-sm font-label-md text-on-primary bg-primary hover:bg-primary-container focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary disabled:opacity-50 transition-colors">
            {{ isLoading() ? 'Verificando…' : 'Entrar' }}
          </button>
        </form>
      </div>

      <div *ngIf="tokenData() && (!activeQuestion() || activeQuestion()?.estado !== 'activa')"
        class="flex-1 flex flex-col items-center justify-center p-4 text-center animate-fade-in">
        <h3 class="text-headline-lg font-bold text-on-surface">Esperando pregunta</h3>
        <p class="text-body-lg text-on-surface-variant mt-4 max-w-md">
          {{ activeQuestion()?.estado === 'cerrada' ? 'La votación se cerró.' : 'La votación comenzará en breve.' }}
          <br>Actualiza esta pantalla cuando se anuncie la siguiente pregunta.
        </p>
        <div *ngIf="errorMsg()" role="status" aria-live="polite" class="mt-4 text-error text-sm">{{ errorMsg() }}</div>
        <div class="mt-6 flex flex-col sm:flex-row gap-3">
          <button type="button" (click)="refreshVotingState()" [disabled]="isCheckingVote() || !navigatorOnLine()"
            class="bg-primary text-on-primary px-5 py-3 rounded-xl font-medium disabled:opacity-50">
            {{ isCheckingVote() ? 'Consultando…' : 'Actualizar votación' }}
          </button>
          <button type="button" (click)="logout()" class="text-primary px-5 py-3 font-label-md hover:underline">Salir</button>
        </div>
      </div>

      <div *ngIf="tokenData() && activeQuestion()?.estado === 'activa' && hasVoted() && voteConfirmedThisSession()"
        class="flex-1 flex flex-col items-center justify-center p-4 text-center animate-fade-in">
        <h3 class="text-display-lg font-bold text-on-surface">¡Voto confirmado!</h3>
        <p class="text-body-lg text-on-surface-variant mt-4 max-w-md">
          El servidor confirmó el registro. Espera a que se anuncie la siguiente pregunta.
        </p>
      </div>

      <div *ngIf="tokenData() && activeQuestion()?.estado === 'activa' && hasVoted() && !voteConfirmedThisSession()"
        class="flex-1 flex flex-col items-center justify-center p-4 text-center animate-fade-in">
        <h3 class="text-headline-lg font-bold text-on-surface">Código ya utilizado</h3>
        <p class="text-body-lg text-on-surface-variant mt-4 max-w-md" role="status" aria-live="polite">
          El servidor registra que este código ya se usó para esta pregunta. No es posible confirmar si corresponde a este dispositivo. Si no reconoces el envío, contacta a la mesa de ayuda.
        </p>
      </div>

      <main *ngIf="tokenData() && activeQuestion()?.estado === 'activa' && !hasVoted()"
        class="flex-1 flex flex-col items-center justify-center p-container-margin md:p-section-gap max-w-[1200px] mx-auto w-full relative animate-fade-in">
        <div class="w-full max-w-[600px] mx-auto flex flex-col gap-section-gap mt-12 md:mt-0">
          <div class="text-center flex flex-col gap-stack-md">
            <span class="font-label-md text-label-md text-primary uppercase tracking-widest">Pregunta de votación</span>
            <h1 class="font-headline-lg text-headline-lg text-on-surface md:text-[36px] text-[28px] leading-tight">
              {{ activeQuestion()?.enunciado }}
            </h1>
            <p class="font-body-lg text-body-lg text-on-surface-variant max-w-md mx-auto">
              Selecciona una opción y confirma tu voto.
            </p>
          </div>

          <div class="flex flex-col gap-stack-md w-full">
            <button *ngFor="let opcion of activeQuestion()?.opciones; let i = index"
              type="button" (click)="selectOption(opcion.id)"
              [disabled]="isVoting() || isPendingConfirmation()"
              [attr.aria-pressed]="selectedOptionId() === opcion.id"
              [ngClass]="getButtonClass(i, opcion.id)"
              class="w-full min-h-[80px] rounded-[15px] p-4 flex items-center justify-center border-2 outline-none transition-all duration-200">
              <span class="font-headline-md text-[24px] md:text-headline-md font-bold" [ngClass]="getTextClass(i)">
                {{ opcion.texto_opcion }}
              </span>
            </button>
          </div>

          <div *ngIf="errorMsg()" role="alert" aria-live="polite" class="text-error text-sm text-center bg-error-container p-3 rounded-lg">
            {{ errorMsg() }}
          </div>
          <div *ngIf="isPendingConfirmation()" class="text-center space-y-3" role="status" aria-live="polite">
            <p class="text-on-surface-variant text-sm">No hay confirmación todavía. El voto no se muestra como aceptado.</p>
            <button type="button" (click)="verifyPendingVote()" [disabled]="isVoting()"
              class="w-full border border-primary text-primary px-6 py-3 rounded-xl font-medium disabled:opacity-50">
              {{ isVoting() ? 'Verificando…' : 'Verificar confirmación' }}
            </button>
            <button *ngIf="canRetryVote()" type="button" (click)="submitVote(true)" [disabled]="isVoting()"
              class="w-full bg-primary text-on-primary px-6 py-3 rounded-xl font-medium disabled:opacity-50">
              Reintentar el mismo envío
            </button>
          </div>
          <div *ngIf="!isPendingConfirmation()" class="mt-2 flex justify-center w-full">
            <button type="button" (click)="submitVote()" [disabled]="!selectedOptionId() || isVoting()"
              class="w-full bg-primary text-on-primary px-6 py-4 rounded-2xl font-headline-md text-[20px] font-bold disabled:opacity-50 disabled:cursor-not-allowed hover:bg-primary-container hover:text-on-primary-container shadow-lg transition-all active:scale-95 flex justify-center items-center gap-2">
              {{ isVoting() ? 'Enviando…' : 'Confirmar voto' }}
            </button>
          </div>
        </div>
      </main>
    </div>
  `,
})
export class AttendeeComponent {
  private readonly data = inject(DataService);

  accessCode = '';
  tokenData = signal<{ assembly_id: string } | null>(null);
  activeQuestion = signal<VotingQuestion | null>(null);
  isLoading = signal(false);
  isCheckingVote = signal(false);
  isVoting = signal(false);
  errorMsg = signal('');
  hasVoted = signal(false);
  voteConfirmedThisSession = signal(false);
  selectedOptionId = signal<string | null>(null);
  isPendingConfirmation = signal(false);
  canRetryVote = signal(false);
  navigatorOnLine = signal(typeof navigator === 'undefined' ? true : navigator.onLine);

  private requestId: string | null = null;
  private lastQuestionId: string | null = null;
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    const updateOnlineState = () => this.navigatorOnLine.set(navigator.onLine);
    window.addEventListener('online', updateOnlineState);
    window.addEventListener('offline', updateOnlineState);
    this.destroyRef.onDestroy(() => {
      window.removeEventListener('online', updateOnlineState);
      window.removeEventListener('offline', updateOnlineState);
    });
  }

  async login(): Promise<void> {
    const code = this.normalizeCode(this.accessCode);
    if (code.length < 12 || code.length > 32) {
      this.errorMsg.set('Revisa el código e inténtalo de nuevo.');
      return;
    }
    this.accessCode = code;
    this.isLoading.set(true);
    await this.loadVoterContext();
    this.isLoading.set(false);
  }

  async refreshVotingState(): Promise<void> {
    if (!this.tokenData() || this.isCheckingVote()) return;
    await this.loadVoterContext();
  }

  private async loadVoterContext(): Promise<void> {
    this.isCheckingVote.set(true);
    this.errorMsg.set('');
    try {
      const context = await this.data.getVoterContext(this.normalizeCode(this.accessCode));
      if (context.status === 'invalid_code') {
        this.tokenData.set(null);
        this.activeQuestion.set(null);
        this.hasVoted.set(false);
        this.errorMsg.set('Código inválido. Verifica los caracteres e inténtalo de nuevo.');
        return;
      }
      if (context.status === 'assembly_closed') {
        this.tokenData.set(null);
        this.activeQuestion.set(null);
        this.errorMsg.set('Esta asamblea ya está cerrada.');
        return;
      }
      if (!context.assembly_id) throw new Error('invalid_context');

      this.tokenData.set({ assembly_id: context.assembly_id });
      this.activeQuestion.set(context.question ?? null);
      const questionId = context.question?.id ?? null;
      if (questionId !== this.lastQuestionId) {
        this.selectedOptionId.set(null);
        this.requestId = null;
        this.isPendingConfirmation.set(false);
        this.canRetryVote.set(false);
        this.voteConfirmedThisSession.set(false);
        this.lastQuestionId = questionId;
      }
      this.hasVoted.set(Boolean(context.has_voted));
      if (context.has_voted) {
        this.isPendingConfirmation.set(false);
        this.canRetryVote.set(false);
      }
    } catch {
      this.errorMsg.set('No se pudo consultar la votación. Revisa tu conexión e inténtalo de nuevo.');
    } finally {
      this.isCheckingVote.set(false);
    }
  }

  logout(): void {
    this.tokenData.set(null);
    this.activeQuestion.set(null);
    this.accessCode = '';
    this.hasVoted.set(false);
    this.voteConfirmedThisSession.set(false);
    this.selectedOptionId.set(null);
    this.requestId = null;
    this.lastQuestionId = null;
    this.isPendingConfirmation.set(false);
    this.canRetryVote.set(false);
    this.errorMsg.set('');
  }

  selectOption(optionId: string): void {
    const allowed = this.activeQuestion()?.opciones.some((option) => option.id === optionId);
    if (!allowed || this.hasVoted() || this.isVoting() || this.isPendingConfirmation()) return;
    this.selectedOptionId.set(optionId);
  }

  async submitVote(retrySameRequest = false): Promise<void> {
    if (this.isVoting() || this.hasVoted()) return;

    const question = this.activeQuestion();
    const optionId = this.selectedOptionId();
    if (!question || question.estado !== 'activa' || !this.tokenData() || !optionId) {
      if (question?.estado !== 'activa') this.errorMsg.set('La votación está cerrada o no hay una pregunta activa.');
      return;
    }
    if (retrySameRequest && (!this.isPendingConfirmation() || !this.requestId || !this.canRetryVote())) return;

    this.isVoting.set(true);
    this.errorMsg.set('');
    this.canRetryVote.set(false);
    this.requestId ??= crypto.randomUUID();

    try {
      const result = await this.data.castVote(
        this.accessCode,
        question.id,
        optionId,
        this.requestId,
      );
      this.handleVoteResult(result.status);
    } catch (error) {
      const retryable = error instanceof VotingApiError && error.retryable;
      this.isPendingConfirmation.set(true);
      this.canRetryVote.set(retryable);
      this.errorMsg.set('Se perdió la conexión antes de recibir confirmación. Verifica el estado antes de volver a enviar.');
    } finally {
      this.isVoting.set(false);
    }
  }

  async verifyPendingVote(): Promise<void> {
    const questionId = this.activeQuestion()?.id;
    if (!questionId || !this.requestId || this.isVoting()) return;
    this.isVoting.set(true);
    this.errorMsg.set('');
    try {
      const confirmed = await this.data.verifyVote(this.accessCode, questionId, this.requestId);
      if (confirmed) {
        this.markVoteConfirmed();
        return;
      }

      await this.loadVoterContext();
      if (this.hasVoted()) {
        this.markCredentialUsedWithoutRequestConfirmation();
      } else if (this.activeQuestion()?.estado === 'activa') {
        this.canRetryVote.set(true);
        this.errorMsg.set('El servidor no encuentra una confirmación. Puedes reintentar el mismo envío.');
      } else {
        this.canRetryVote.set(false);
        this.errorMsg.set('No hay confirmación y la votación ya se cerró. Contacta a la mesa de ayuda.');
      }
    } catch {
      this.errorMsg.set('No se pudo verificar el estado. Revisa tu conexión y vuelve a intentarlo.');
      this.canRetryVote.set(false);
    } finally {
      this.isVoting.set(false);
    }
  }

  private handleVoteResult(status: string): void {
    switch (status) {
      case 'accepted':
      case 'already_confirmed':
        this.markVoteConfirmed();
        break;
      case 'already_voted':
        this.markCredentialUsedWithoutRequestConfirmation();
        break;
      case 'invalid_code':
        this.tokenData.set(null);
        this.hasVoted.set(false);
        this.errorMsg.set('El código no es válido. Contacta a la mesa de ayuda.');
        break;
      case 'voting_closed': {
        this.isPendingConfirmation.set(false);
        this.canRetryVote.set(false);
        const question = this.activeQuestion();
        if (question) this.activeQuestion.set({ ...question, estado: 'cerrada' });
        this.selectedOptionId.set(null);
        this.requestId = null;
        this.errorMsg.set('La votación se cerró antes de aceptar el envío.');
        break;
      }
      case 'invalid_option':
        this.errorMsg.set('La opción ya no está disponible. Actualiza la votación.');
        break;
      default:
        this.isPendingConfirmation.set(true);
        this.errorMsg.set('No se pudo confirmar el estado del voto. Verifícalo antes de reenviar.');
    }
  }

  private markVoteConfirmed(): void {
    this.hasVoted.set(true);
    this.voteConfirmedThisSession.set(true);
    this.isPendingConfirmation.set(false);
    this.canRetryVote.set(false);
    this.errorMsg.set('');
  }

  private markCredentialUsedWithoutRequestConfirmation(): void {
    this.hasVoted.set(true);
    this.voteConfirmedThisSession.set(false);
    this.isPendingConfirmation.set(false);
    this.canRetryVote.set(false);
    this.errorMsg.set('El código ya fue utilizado para esta pregunta. No se puede confirmar si corresponde a este envío.');
  }

  private normalizeCode(value: string): string {
    return value.trim().toUpperCase();
  }

  getButtonClass(index: number, optionId: string): string {
    const isSelected = this.selectedOptionId() === optionId;
    const base = index === 0
      ? 'bg-blue-800 border-transparent'
      : index === 1
        ? 'bg-blue-600 border-transparent'
        : 'bg-blue-200 border-transparent';
    return isSelected
      ? `${base} ring-4 ring-primary-container opacity-100`
      : this.selectedOptionId()
        ? `${base} opacity-30 grayscale`
        : base;
  }

  getTextClass(index: number): string {
    return index < 2 ? 'text-white' : 'text-blue-900';
  }
}
