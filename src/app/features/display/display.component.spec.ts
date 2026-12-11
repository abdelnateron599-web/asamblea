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

const finalOptions = [
  { id: '22222222-2222-4222-8222-222222222222', texto_opcion: 'A favor' },
  { id: '33333333-3333-4333-8333-333333333333', texto_opcion: 'En contra' },
  { id: '44444444-4444-4444-8444-444444444444', texto_opcion: 'Abstención' },
];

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
  component.displayVotes.set(totalVotes);
  fixture.detectChanges();
  const rendered = (fixture.nativeElement as HTMLElement).textContent ?? '';
  fixture.destroy();
  return rendered.replace(/\s+/g, ' ').trim();
}

function renderFinalResults(counts: [number, number, number], totalVotes: number) {
  const fixture = TestBed.createComponent(DisplayComponent);
  const component = fixture.componentInstance;
  component.assemblyId.set('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  component.snapshot.set({
    assembly_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    version: 'test',
    question: { ...question, estado: 'cerrada' as const, opciones: finalOptions },
    eligible_count: 500,
    total_votes: totalVotes,
    show_results_while_open: false,
    results: finalOptions.map((option, index) => ({ optionId: option.id, count: counts[index] })),
  });
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const rendered = (element.textContent ?? '').replace(/\s+/g, ' ').trim();
  const percentages = [...element.querySelectorAll('[role="progressbar"]')]
    .map((bar) => Number(bar.getAttribute('aria-valuenow')));
  const breakdown = element.querySelector('[aria-label="Desglose de resultados"]')?.textContent ?? '';
  const segmentColors = [...element.querySelectorAll('svg g circle')]
    .map((segment) => segment.getAttribute('stroke'));
  fixture.destroy();
  return { rendered, breakdown, percentages, segmentColors };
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

  it('shows the participation count without a duplicate small vote total or credential totals', () => {
    const rendered = renderParticipation(500);
    expect(rendered).toContain('Participación registrada');
    expect(rendered).toContain('0');
    expect(rendered).not.toContain('votos registrados');
    expect(rendered).not.toMatch(/código|credencial|elegible/i);
  });

  it('reflects the stored vote count while the question remains open', () => {
    expect(renderParticipation(500, 37)).toContain('37');
  });

  it('shows zero votes without creating non-zero segments or percentages', () => {
    const results = renderFinalResults([0, 0, 0], 0);
    expect(results.rendered).toContain('Votación finalizada');
    expect(results.rendered).toContain('Total de votos');
    expect(results.rendered).toContain('A favor');
    expect(results.rendered).toContain('En contra');
    expect(results.rendered).toContain('Abstención');
    expect(results.percentages).toEqual([0, 0, 0]);
    expect(results.breakdown).not.toContain('%');
  });

  it('keeps the tally and percentages consistent for ties and a 100 percent result', () => {
    const tie = renderFinalResults([2, 2, 0], 4);
    expect(tie.percentages).toEqual([50, 50, 0]);
    expect(tie.rendered).toContain('50');
    expect(tie.breakdown).not.toContain('%');

    const unanimous = renderFinalResults([5, 0, 0], 5);
    expect(unanimous.percentages).toEqual([100, 0, 0]);
    expect(unanimous.rendered).toContain('5 votos');
    expect(unanimous.segmentColors).toEqual(['#15803d', '#dc2626', '#6b7280']);
  });
});
