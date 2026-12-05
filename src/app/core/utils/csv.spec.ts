import { describe, expect, it } from 'vitest';
import { encodeCsv } from './csv';

describe('encodeCsv', () => {
  it('escapes quotes, commas, and new lines in cells', () => {
    expect(encodeCsv(['Nombre'], [['Asamblea, "Norte"\n2026']]))
      .toBe('"Nombre"\r\n"Asamblea, ""Norte""\n2026"');
  });

  it('prefixes spreadsheet formula markers', () => {
    expect(encodeCsv(['Dato'], [['=1+1'], ['  @SUM(A1:A2)'], ['-2']]))
      .toBe('"Dato"\r\n"\'=1+1"\r\n"\'  @SUM(A1:A2)"\r\n"\'-2"');
  });
});
