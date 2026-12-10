import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('DisplayComponent anonymous participation status', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [DisplayComponent],
      providers: [
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
        { provide: DataService, useValue: { getAssemblySnapshot: vi.fn() } },
      ],
    });
  });

  it('shows registered votes without exposing identity or credential totals', () => {
    const rendered = renderParticipation(500);
    expect(rendered).toContain('0 votos registrados');
    expect(rendered).not.toMatch(/código|credencial|elegible/i);
  });

  it('reflects the stored vote count while the question remains open', () => {
    expect(renderParticipation(500, 37)).toContain('37 votos registrados');
  });
});
