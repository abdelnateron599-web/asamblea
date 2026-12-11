import { Injectable, Injector, inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { orderVotingOptions } from '../utils/voting-options';

export interface VotingOption {
  id: string;
  texto_opcion: string;
}

export interface VotingQuestion {
  id: string;
  enunciado: string;
  estado: 'activa' | 'cerrada' | 'creada';
  opciones: VotingOption[];
}

export interface VoterContext {
  status: 'ready' | 'waiting' | 'assembly_closed' | 'assembly_not_found' | 'invalid_request' | 'rate_limited';
  assembly_id?: string;
  question?: VotingQuestion | null;
  has_voted?: boolean;
  retry_after_seconds?: number;
}

export interface VoteSubmission {
  status: 'accepted' | 'already_confirmed' | 'already_voted' | 'session_required' | 'voting_closed'
    | 'invalid_option' | 'invalid_request' | 'rate_limited' | 'request_conflict';
  retry_after_seconds?: number;
}

export interface TallySnapshot {
  assembly_id: string;
  version: string;
  question: VotingQuestion | null;
  eligible_count: number;
  total_votes: number;
  show_results_while_open: boolean;
  results: Array<{ optionId: string; count: number }>;
}

export interface QuestionResult {
  id: string;
  orden: number;
  enunciado: string;
  estado: string;
  total_votes: number;
  options: Array<{ id: string; texto_opcion: string; count: number; percentage: number | null }>;
}

export class VotingApiError extends Error {
  constructor(
    readonly code: string,
    readonly status = 0,
    readonly retryable = false,
  ) {
    super(code);
    this.name = 'VotingApiError';
  }
}

const REQUEST_TIMEOUT_MS = 8_000;
const MAX_RETRIES = 2;
const MAX_RETRY_AFTER_MS = 10_000;
const SAFE_RPC_ERROR_CODES = new Set([
  'ASSEMBLY_HAS_VOTES',
  'ASSEMBLY_NOT_FOUND',
  'ASSEMBLY_HAS_DEPENDENCIES',
  'ADMIN_REQUIRED',
]);

@Injectable({ providedIn: 'root' })
export class DataService {
  private readonly injector = inject(Injector);

  async getVoterContext(assemblyId: string): Promise<VoterContext> {
    const context = await this.callVoterApi<VoterContext>(`/api/voter-context?assembly=${encodeURIComponent(assemblyId)}`);
    if (!context.question) return context;
    return {
      ...context,
      question: { ...context.question, opciones: orderVotingOptions(context.question.opciones) },
    };
  }

  castVote(
    questionId: string,
    optionId: string,
    requestId: string,
  ): Promise<VoteSubmission> {
    return this.callVoterApi('/api/submit-vote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        p_question_id: questionId,
        p_option_id: optionId,
        p_request_id: requestId,
      }),
    });
  }

  async getAssemblySnapshot(assemblyId: string): Promise<TallySnapshot> {
    const snapshot = await this.callRpc<TallySnapshot>('get_assembly_snapshot', { p_assembly_id: assemblyId }, true, true);
    if (!snapshot.question) return snapshot;
    return {
      ...snapshot,
      question: { ...snapshot.question, opciones: orderVotingOptions(snapshot.question.opciones) },
    };
  }

  setLiveResults(assemblyId: string, enabled: boolean): Promise<void> {
    return this.callRpc('admin_set_live_results', {
      p_assembly_id: assemblyId,
      p_enabled: enabled,
    }, true, false);
  }

  async getAssemblyResults(assemblyId: string): Promise<QuestionResult[]> {
    const results = await this.callRpc<QuestionResult[]>('admin_get_assembly_results', { p_assembly_id: assemblyId }, true, true);
    return results.map((question) => ({ ...question, options: orderVotingOptions(question.options) }));
  }

  saveQuestion(assemblyId: string, questionId: string | null, text: string, options: string[]) {
    return this.callRpc('admin_save_question', {
      p_assembly_id: assemblyId,
      p_question_id: questionId,
      p_enunciado: text,
      p_options: options,
    }, true, false);
  }

  activateQuestion(assemblyId: string, questionId: string) {
    return this.callRpc('admin_activate_question', {
      p_assembly_id: assemblyId,
      p_question_id: questionId,
    }, true, false);
  }

  closeQuestion(questionId: string) {
    return this.callRpc('admin_close_question', { p_question_id: questionId }, true, false);
  }

  closeAssembly(assemblyId: string) {
    return this.callRpc('admin_close_assembly', { p_assembly_id: assemblyId }, true, false);
  }

  deleteQuestion(questionId: string) {
    return this.callRpc('admin_delete_question_if_unused', { p_question_id: questionId }, true, false);
  }

  deleteAssembly(assemblyId: string) {
    return this.callRpc('admin_delete_assembly_if_unused', { p_assembly_id: assemblyId }, true, false);
  }

  private async callVoterApi<T>(path: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const headers = new Headers(init.headers);
      headers.set('Accept', 'application/json');
      headers.set('Cache-Control', 'no-store');
      headers.set('Pragma', 'no-cache');
      const response = await fetch(path, {
        ...init,
        mode: 'same-origin',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
        headers,
      });
      const responseText = await response.text();
      let payload: unknown = null;
      try {
        payload = responseText ? JSON.parse(responseText) : null;
      } catch {
        throw new VotingApiError('invalid_response', response.status, response.status >= 500);
      }
      if (response.status === 429 && payload && typeof payload === 'object'
        && 'status' in payload && payload.status === 'rate_limited') {
        return payload as T;
      }
      if (!response.ok) {
        const code = payload && typeof payload === 'object' && 'error' in payload
          ? String(payload.error)
          : 'request_failed';
        throw new VotingApiError(code, response.status, response.status === 408 || response.status >= 500);
      }
      if (!payload || typeof payload !== 'object') throw new VotingApiError('invalid_response', response.status);
      return payload as T;
    } catch (error) {
      if (error instanceof VotingApiError) throw error;
      const retryable = error instanceof TypeError || (error instanceof DOMException && error.name === 'AbortError');
      throw new VotingApiError('connection_unavailable', 0, retryable);
    } finally {
      clearTimeout(timeout);
    }
  }

  private async callRpc<T>(
    functionName: string,
    parameters: Record<string, unknown>,
    authenticated: boolean,
    retryTransient: boolean,
  ): Promise<T> {
    const accessToken = authenticated ? await this.getAccessToken() : environment.supabaseAnonKey;
    const requestUrl = `${environment.supabaseUrl}/rest/v1/rpc/${functionName}`;

    for (let attempt = 0; ; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const response = await fetch(requestUrl, {
          method: 'POST',
          mode: 'cors',
          credentials: 'omit',
          cache: 'no-store',
          signal: controller.signal,
          headers: {
            apikey: environment.supabaseAnonKey,
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'Cache-Control': 'no-store',
            Pragma: 'no-cache',
          },
          body: JSON.stringify(parameters),
        });

        if (!response.ok) {
          const retryable = response.status === 429 || response.status >= 500;
          let code = 'request_failed';
          try {
            const payload = await response.clone().json() as { message?: unknown };
            if (typeof payload.message === 'string' && SAFE_RPC_ERROR_CODES.has(payload.message)) {
              code = payload.message;
            }
          } catch {
            // Keep backend details hidden unless they match a safe, user-facing code above.
          }
          const error = new VotingApiError(code, response.status, retryable);
          if (!retryTransient || !retryable || attempt >= MAX_RETRIES) throw error;
          const waitMs = this.retryDelay(attempt, response.headers.get('Retry-After'));
          if (waitMs > MAX_RETRY_AFTER_MS) throw error;
          await this.delay(waitMs);
          continue;
        }

        const responseText = await response.text();
        if (!responseText) return null as T;
        try {
          return JSON.parse(responseText) as T;
        } catch {
          throw new VotingApiError('invalid_response', response.status, false);
        }
      } catch (error) {
        if (error instanceof VotingApiError) throw error;
        const retryable = error instanceof TypeError || (error instanceof DOMException && error.name === 'AbortError');
        if (!retryTransient || !retryable || attempt >= MAX_RETRIES) {
          throw new VotingApiError('connection_unavailable', 0, retryable);
        }
        await this.delay(this.retryDelay(attempt));
      } finally {
        clearTimeout(timeout);
      }
    }
  }

  private async getAccessToken(): Promise<string> {
    const { SupabaseService } = await import('./supabase.service');
    const { data, error } = await this.injector.get(SupabaseService).client.auth.getSession();
    if (error || !data.session?.access_token) throw new VotingApiError('admin_session_required', 401);
    return data.session.access_token;
  }

  private retryDelay(attempt: number, retryAfter: string | null = null): number {
    if (retryAfter) {
      const seconds = Number(retryAfter);
      const delayMs = Number.isFinite(seconds)
        ? seconds * 1_000
        : Math.max(0, Date.parse(retryAfter) - Date.now());
      if (Number.isFinite(delayMs)) return delayMs;
    }
    return Math.min(500 * (2 ** attempt) + Math.random() * 300, MAX_RETRY_AFTER_MS);
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
}
