import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { AttendeeComponent } from './attendee.component';
import { DataService, VotingApiError } from '../../core/services/data.service';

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
  return { status: 'ready' as const, assembly_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', question, has_voted: hasVoted };
}

describe('AttendeeComponent', () => {
  it('shows success only after the voting API confirms persistence', async () => {
    const api = {
      getVoterContext: vi.fn().mockResolvedValue(readyContext()),
      castVote: vi.fn().mockResolvedValue({ status: 'accepted' }),
      verifyVote: vi.fn().mockResolvedValue(false),
    };
    TestBed.configureTestingModule({
      imports: [AttendeeComponent],
      providers: [{ provide: DataService, useValue: api }],
    });
    const fixture = TestBed.createComponent(AttendeeComponent);
    const component = fixture.componentInstance;
    component.accessCode = '0042';
    await component.login();
    component.selectOption(question.opciones[0].id);

    await component.submitVote();

    expect(api.castVote).toHaveBeenCalledTimes(1);
    expect(component.voteConfirmedThisSession()).toBe(true);
    expect(component.isPendingConfirmation()).toBe(false);
  });

  it('keeps a lost response pending and does not assert success when verification is false', async () => {
    const api = {
      getVoterContext: vi.fn().mockResolvedValue(readyContext()),
      castVote: vi.fn().mockRejectedValue(new VotingApiError('connection_unavailable', 0, true)),
      verifyVote: vi.fn().mockResolvedValue(false),
    };
    TestBed.configureTestingModule({
      imports: [AttendeeComponent],
      providers: [{ provide: DataService, useValue: api }],
    });
    const fixture = TestBed.createComponent(AttendeeComponent);
    const component = fixture.componentInstance;
    component.accessCode = '0042';
    await component.login();
    component.selectOption(question.opciones[0].id);
    await component.submitVote();

    expect(component.isPendingConfirmation()).toBe(true);
    expect(component.voteConfirmedThisSession()).toBe(false);
    await component.verifyPendingVote();
    expect(component.isPendingConfirmation()).toBe(true);
    expect(component.voteConfirmedThisSession()).toBe(false);
    expect(component.canRetryVote()).toBe(true);
  });

  it('does not count a second tab response as confirmation of this request', async () => {
    const api = {
      getVoterContext: vi.fn().mockResolvedValue(readyContext()),
      castVote: vi.fn().mockResolvedValue({ status: 'already_voted' }),
      verifyVote: vi.fn().mockResolvedValue(false),
    };
    TestBed.configureTestingModule({
      imports: [AttendeeComponent],
      providers: [{ provide: DataService, useValue: api }],
    });
    const fixture = TestBed.createComponent(AttendeeComponent);
    const component = fixture.componentInstance;
    component.accessCode = '0042';
    await component.login();
    component.selectOption(question.opciones[0].id);
    await component.submitVote();

    expect(component.hasVoted()).toBe(true);
    expect(component.voteConfirmedThisSession()).toBe(false);
    expect(component.isPendingConfirmation()).toBe(false);
  });

  it('rejects a three-digit code before contacting the voting API', async () => {
    const api = { getVoterContext: vi.fn() };
    TestBed.configureTestingModule({
      imports: [AttendeeComponent],
      providers: [{ provide: DataService, useValue: api }],
    });
    const fixture = TestBed.createComponent(AttendeeComponent);
    const component = fixture.componentInstance;
    component.accessCode = '042';

    await component.login();

    expect(api.getVoterContext).not.toHaveBeenCalled();
    expect(component.errorMsg()).toBeTruthy();
  });

  it('rejects previously issued long codes before contacting the voting API', async () => {
    const api = { getVoterContext: vi.fn() };
    TestBed.configureTestingModule({
      imports: [AttendeeComponent],
      providers: [{ provide: DataService, useValue: api }],
    });
    const fixture = TestBed.createComponent(AttendeeComponent);
    const component = fixture.componentInstance;
    component.accessCode = 'AB12CD34EF56GH789012';

    await component.login();

    expect(api.getVoterContext).not.toHaveBeenCalled();
    expect(component.errorMsg()).toBeTruthy();
  });
});
