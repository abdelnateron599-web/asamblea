import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { DataService } from '../../core/services/data.service';
import { DisplayComponent } from './display.component';

const question = {
  id: '11111111-1111-4111-8111-111111111111',
  enunciado: 'Pregunta de prueba',
  estado: 'activa' as const,
  opciones: [{ id: '22222222-2222-4222-8222-222222222222', texto_opcion: 'Sí' }],
};

function renderParticipation(eligibleCount: number, totalVotes = 0): string {
  const fixture = TestBed.createComponent(DisplayComponent);
  const component = fixture.componentInstance;
  component.assemblyId.set('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  component.snapshot.set({
    assembly_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    version: 'test',
    question,
    eligible_count: eligibleCount,
    total_votes: totalVotes,
    show_results_while_open: false,
    results: [],
  });
  fixture.detectChanges();
  const rendered = (fixture.nativeElement as HTMLElement).textContent ?? '';
  fixture.destroy();
  return rendered.replace(/\s+/g, ' ').trim();
}

describe('DisplayComponent participation status', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [DisplayComponent],
      providers: [
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
        { provide: DataService, useValue: { getAssemblySnapshot: vi.fn() } },
      ],
    });
  });

  it('explains when the assembly has no enabled four-digit codes', () => {
    expect(renderParticipation(0)).toContain('No hay códigos de cuatro cifras habilitados');
  });

  it('shows the vote count and a true zero percent when no votes are registered yet', () => {
    expect(renderParticipation(500)).toContain('0 de 500 códigos habilitados · 0%');
  });
});
