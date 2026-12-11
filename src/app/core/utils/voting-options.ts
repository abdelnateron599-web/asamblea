export interface VotingOptionLabel {
  texto_opcion: string;
}

const OPTION_PRIORITY = new Map([
  ['a favor', 0],
  ['en contra', 1],
  ['abstencion', 2],
]);

function normalizeOptionLabel(label: string): string {
  return label
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es');
}

export function getVotingOptionKind(label: string): 'favor' | 'against' | 'abstention' | 'other' {
  const normalized = normalizeOptionLabel(label);
  if (normalized === 'a favor') return 'favor';
  if (normalized === 'en contra') return 'against';
  if (normalized === 'abstencion') return 'abstention';
  return 'other';
}

export function orderVotingOptions<T extends VotingOptionLabel>(options: readonly T[]): T[] {
  return options
    .map((option, originalIndex) => ({
      option,
      originalIndex,
      priority: OPTION_PRIORITY.get(normalizeOptionLabel(option.texto_opcion)),
    }))
    .sort((left, right) => {
      if (left.priority !== undefined && right.priority !== undefined) {
        return left.priority - right.priority || left.originalIndex - right.originalIndex;
      }
      if (left.priority !== undefined) return -1;
      if (right.priority !== undefined) return 1;
      return left.originalIndex - right.originalIndex;
    })
    .map(({ option }) => option);
}
