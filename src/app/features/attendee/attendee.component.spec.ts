import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AttendeeComponent } from './attendee.component';
import { DataService, VotingApiError } from '../../core/services/data.service';

const assemblyId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const question = {
  id: '11111111-1111-4111-8111-111111111111',
  enunciado: '¿Aprueba la propuesta?',
  estado: 'activa' as const,
  opciones: [
    { id: '22222222-2222-4222-8222-222222222222', texto_opcion: 'Sí' },
    { id: '33333333-3333-4333-8333-333333333333', texto_opcion: 'No' },
  ],
};

function readyContext(hasVoted = false) {
  return { status: 'ready' as const, assembly_id: assemblyId, question, has_voted: hasVoted };
}

function configure(api: Pick<DataService, 'getVoterContext' | 'castVote'>) {
  TestBed.configureTestingModule({
    imports: [AttendeeComponent],
    providers: [
      { provide: DataService, useValue: api },
      { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({ assembly: assemblyId })) } },
    ],
  });
}

async function createFixture() {
  const fixture = TestBed.createComponent(AttendeeComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return fixture;
}

describe('AttendeeComponent anonymous voting flow', () => {
  beforeEach(() => localStorage.clear());

  it('enters from the assembly link without a voter code and confirms only after persistence', async () => {
    const api = {
      getVoterContext: vi.fn().mockResolvedValue(readyContext()),
      castVote: vi.fn().mockResolvedValue({ status: 'accepted' }),
    };
    configure(api);
    const fixture = await createFixture();
    const component = fixture.componentInstance;
    expect(api.getVoterContext).toHaveBeenCalledWith(assemblyId);
    expect((fixture.nativeElement as HTMLElement).querySelector('input')).toBeNull();

    component.selectOption(question.opciones[0].id);
    expect(component.getButtonClass(question.opciones[0].id)).toContain('bg-primary-fixed');
    expect(component.getButtonClass(question.opciones[1].id)).toContain('bg-surface-container-lowest');
    expect(component.getButtonClass(question.opciones[1].id)).not.toMatch(/opacity|grayscale/);
    await component.submitVote();

    expect(api.castVote).toHaveBeenCalledTimes(1);
    expect(component.voteConfirmedThisSession()).toBe(true);
    expect(component.isPendingConfirmation()).toBe(false);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Actualizar votación');
    fixture.destroy();
  });

  it('loads a newly started question automatically while the participant page is open', async () => {
    vi.useFakeTimers();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    const previousVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    const api = {
      getVoterContext: vi.fn()
        .mockResolvedValueOnce({ status: 'ready', assembly_id: assemblyId, question: null, has_voted: false })
        .mockResolvedValueOnce(readyContext()),
      castVote: vi.fn(),
    };

    try {
      configure(api);
      const fixture = TestBed.createComponent(AttendeeComponent);
      fixture.detectChanges();
      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).textContent).toContain('Esperando votación');

      await vi.advanceTimersByTimeAsync(15_000);
      await Promise.resolve();
      fixture.detectChanges();

      expect(api.getVoterContext).toHaveBeenCalledTimes(2);
      expect(fixture.componentInstance.activeQuestion()?.id).toBe(question.id);
      expect((fixture.nativeElement as HTMLElement).textContent).toContain(question.enunciado);
      expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Actualizar votación');
      fixture.destroy();
    } finally {
      random.mockRestore();
      vi.useRealTimers();
      if (previousVisibility) Object.defineProperty(document, 'visibilityState', previousVisibility);
      else Reflect.deleteProperty(document, 'visibilityState');
    }
  });

  it('keeps a timeout pending and stores the same idempotency key across reloads', async () => {
    const api = {
      getVoterContext: vi.fn().mockResolvedValueOnce(readyContext()).mockResolvedValueOnce(readyContext(true)),
      castVote: vi.fn()
        .mockRejectedValueOnce(new VotingApiError('connection_unavailable', 0, true))
        .mockResolvedValueOnce({ status: 'already_confirmed' }),
    };
    configure(api);
    const firstFixture = await createFixture();
    const first = firstFixture.componentInstance;
    first.selectOption(question.opciones[0].id);
    await first.submitVote();
    expect(first.isPendingConfirmation()).toBe(true);
    expect(first.voteConfirmedThisSession()).toBe(false);
    const firstRequestId = api.castVote.mock.calls[0][2];
    firstFixture.destroy();

    const reopenedFixture = await createFixture();
    const reopened = reopenedFixture.componentInstance;
    expect(api.castVote).toHaveBeenCalledTimes(2);
    expect(api.castVote.mock.calls[1][2]).toBe(firstRequestId);
    expect(reopened.voteConfirmedThisSession()).toBe(true);
    expect(reopened.isPendingConfirmation()).toBe(false);
    reopenedFixture.destroy();
  });

  it('reports a prior vote without claiming that this request was confirmed', async () => {
    const api = {
      getVoterContext: vi.fn().mockResolvedValue(readyContext()),
      castVote: vi.fn().mockResolvedValue({ status: 'already_voted' }),
    };
    configure(api);
    const fixture = await createFixture();
    const component = fixture.componentInstance;
    component.selectOption(question.opciones[0].id);
    await component.submitVote();

    expect(component.hasVoted()).toBe(true);
    expect(component.voteConfirmedThisSession()).toBe(false);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Ya participaste en esta votación.');
    fixture.destroy();
  });

  it('asks the participant to reopen the link if the cookie session is rejected', async () => {
    const api = {
      getVoterContext: vi.fn().mockResolvedValue(readyContext()),
      castVote: vi.fn().mockResolvedValue({ status: 'session_required' }),
    };
    configure(api);
    const fixture = await createFixture();
    const component = fixture.componentInstance;
    component.selectOption(question.opciones[0].id);
    await component.submitVote();
    fixture.detectChanges();

    expect(component.voteConfirmedThisSession()).toBe(false);
    expect(component.isPendingConfirmation()).toBe(false);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No pudimos validar tu sesión.');
    fixture.destroy();
  });

  it('shows a closed assembly without displaying the waiting state', async () => {
    const api = {
      getVoterContext: vi.fn().mockResolvedValue({ status: 'assembly_closed' }),
      castVote: vi.fn(),
    };
    configure(api);
    const fixture = await createFixture();
    const text = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(text).toContain('La asamblea ha finalizado');
    expect(text).not.toContain('Esperando votación');
    fixture.destroy();
  });
});
