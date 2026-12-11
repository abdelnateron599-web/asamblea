import { describe, expect, it } from 'vitest';
import { orderVotingOptions } from './voting-options';

describe('orderVotingOptions', () => {
  it('places the standard assembly choices in the agreed order and keeps custom choices afterward', () => {
    const options = [
      { texto_opcion: 'Abstención' },
      { texto_opcion: 'Opción adicional' },
      { texto_opcion: 'EN CONTRA' },
      { texto_opcion: 'A Favor' },
    ];

    expect(orderVotingOptions(options).map(({ texto_opcion }) => texto_opcion)).toEqual([
      'A Favor',
      'EN CONTRA',
      'Abstención',
      'Opción adicional',
    ]);
  });

  it('does not mutate the input or reorder unrelated options', () => {
    const options = [{ texto_opcion: 'Otra' }, { texto_opcion: 'Alternativa' }];

    expect(orderVotingOptions(options)).toEqual(options);
    expect(orderVotingOptions(options)).not.toBe(options);
  });
});
