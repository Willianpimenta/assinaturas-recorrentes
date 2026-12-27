import type { Pool } from 'pg';

/** Toda regra que depende de data recebe um relógio. É o que permite testar um ano em milissegundos. */
export interface Relogio {
  agora(): Promise<Date>;
}

export const relogioReal: Relogio = { agora: async () => new Date() };

const DIA_MS = 86_400_000;

/** Relógio da demonstração: a hora real somada aos dias que alguém avançou. */
export class RelogioSimulado implements Relogio {
  constructor(private readonly pool: Pool) {}

  async agora(): Promise<Date> {
    const { rows } = await this.pool.query<{ dias_a_frente: number }>('SELECT dias_a_frente FROM relogio_simulado');
    return new Date(Date.now() + rows[0]!.dias_a_frente * DIA_MS);
  }

  async avancarUmDia(): Promise<void> {
    await this.pool.query('UPDATE relogio_simulado SET dias_a_frente = dias_a_frente + 1');
  }
}
