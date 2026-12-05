import { Injectable, Injector, inject } from '@angular/core';
import { environment } from '../../../environments/environment';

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
  status: 'ready' | 'waiting' | 'invalid_code' | 'assembly_closed';
  assembly_id?: string;
  question?: VotingQuestion | null;
  has_voted?: boolean;
}

export interface VoteSubmission {
  status: 'accepted' | 'already_confirmed' | 'already_voted' | 'invalid_code' | 'voting_closed' | 'invalid_option';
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

@Injectable({ providedIn: 'root' })
export class DataService {
  private readonly injector = inject(Injector);

  getVoterContext(accessCode: string): Promise<VoterContext> {
    return this.callRpc('get_voter_context', { p_access_code: accessCode }, false, true);
  }

  castVote(
    accessCode: string,
    questionId: string,
    optionId: string,
    requestId: string,
  ): Promise<VoteSubmission> {
    return this.callRpc('submit_secret_ballot', {
      p_access_code: accessCode,
      p_question_id: questionId,
      p_option_id: optionId,
      p_request_id: requestId,
    }, false, true);
  }

  verifyVote(accessCode: string, questionId: string, requestId: string): Promise<boolean> {
    return this.callRpc('verify_secret_ballot', {
      p_access_code: accessCode,
      p_question_id: questionId,
      p_request_id: requestId,
    }, false, true);
  }

  getAssemblySnapshot(assemblyId: string): Promise<TallySnapshot> {
    return this.callRpc('get_assembly_snapshot', { p_assembly_id: assemblyId }, true, true);
  }

  setLiveResults(assemblyId: string, enabled: boolean): Promise<void> {
    return this.callRpc('admin_set_live_results', {
      p_assembly_id: assemblyId,
      p_enabled: enabled,
    }, true, false);
  }

  getAssemblyResults(assemblyId: string): Promise<QuestionResult[]> {
    return this.callRpc('admin_get_assembly_results', { p_assembly_id: assemblyId }, true, true);
  }

  countVotingCredentials(assemblyId: string): Promise<number> {
    return this.callRpc('count_voting_credentials', { p_assembly_id: assemblyId }, true, true);
  }

  issueVotingCodes(assemblyId: string, quantity: number): Promise<string[]> {
    return this.callRpc('issue_voting_codes', {
      p_assembly_id: assemblyId,
      p_quantity: quantity,
    }, true, false);
  }

  importVotingCodes(assemblyId: string, codes: string[]): Promise<string[]> {
    return this.callRpc('import_voting_codes', {
      p_assembly_id: assemblyId,
      p_codes: codes,
    }, true, false);
  }

  revokeUnusedVotingCodes(assemblyId: string): Promise<number> {
    return this.callRpc('revoke_unused_voting_codes', {
      p_assembly_id: assemblyId,
    }, true, false);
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
          const error = new VotingApiError('request_failed', response.status, retryable);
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
