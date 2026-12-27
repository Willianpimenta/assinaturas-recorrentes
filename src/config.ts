import { z } from 'zod';

const esquema = z
  .object({
    PORT: z.coerce.number().int().positive().default(3335),
    DATABASE_URL: z.string().min(1, 'defina DATABASE_URL'),
    PROVEDOR_URL: z.url(),
    WEBHOOK_SEGREDO: z.string().min(16, 'use pelo menos 16 caracteres'),
    SIMULACAO: z.stringbool().default(false),
  });

export type Config = z.infer<typeof esquema>;

export function carregarConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const resultado = esquema.safeParse(env);
  if (!resultado.success) {
    throw new Error(`Configuração inválida:\n${z.prettifyError(resultado.error)}`);
  }
  return resultado.data;
}
