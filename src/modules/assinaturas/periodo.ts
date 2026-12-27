export type Intervalo = 'mensal' | 'anual';

const DIA_MS = 86_400_000;

export const somarDias = (data: Date, dias: number): Date => new Date(data.getTime() + dias * DIA_MS);

/**
 * Fim do período que começa em `inicio`. Usa o dia original da assinatura:
 * 31/jan vai para 28/fev e depois para 31/mar, em vez de ficar preso no dia 28.
 */
export function fimDoPeriodo(inicio: Date, intervalo: Intervalo, diaAncora: number): Date {
  const meses = intervalo === 'mensal' ? 1 : 12;
  const fim = new Date(inicio);
  fim.setUTCDate(1);
  fim.setUTCMonth(fim.getUTCMonth() + meses);
  const ultimoDia = new Date(Date.UTC(fim.getUTCFullYear(), fim.getUTCMonth() + 1, 0)).getUTCDate();
  fim.setUTCDate(Math.min(diaAncora, ultimoDia));
  return fim;
}
