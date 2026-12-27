import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import type { Pool } from 'pg';
import swaggerUi from 'swagger-ui-express';
import { z } from 'zod';
import { rotasAssinaturas } from './modules/assinaturas/assinaturas-routes.js';
import { AssinaturasService } from './modules/assinaturas/assinaturas-service.js';
import { CobrancaService } from './modules/cobranca/cobranca-service.js';
import type { ProvedorPagamento } from './modules/pagamentos/provedor.js';
import { rotaWebhook } from './modules/pagamentos/webhook-routes.js';
import { SimulacaoService } from './modules/simulacao/simulacao-service.js';
import { documentoOpenApi } from './openapi.js';
import { ErroHttp, tratarErros } from './shared/erros.js';
import { type Relogio, RelogioSimulado } from './shared/relogio.js';

export interface Dependencias {
  pool: Pool;
  provedor: ProvedorPagamento;
  relogio: Relogio;
  webhookSegredo: string;
}

const PASTA_WEB = fileURLToPath(new URL('../dist/web', import.meta.url));

export function criarApp({ pool, provedor, relogio, webhookSegredo }: Dependencias) {
  const cobranca = new CobrancaService(pool, provedor, relogio);
  const assinaturas = new AssinaturasService(pool, cobranca, relogio);

  const app = express();
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } }));
  app.use('/api', rotaWebhook(cobranca, webhookSegredo));
  app.use(express.json({ limit: '32kb' }));

  app.get('/saude', async (_req, res) => {
    const bancoOk = await pool.query('SELECT 1').then(
      () => true,
      () => false,
    );
    res.status(bancoOk ? 200 : 503).json({ banco: bancoOk });
  });
  app.get('/openapi.json', (_req, res) => {
    res.json(documentoOpenApi);
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(documentoOpenApi));
  app.use('/api', rotasAssinaturas(assinaturas, pool));

  app.get('/api/relogio', async (_req, res) => {
    res.json({ agora: await relogio.agora(), simulado: relogio instanceof RelogioSimulado });
  });
  // Sem SIMULACAO=true esta rota nem existe.
  if (relogio instanceof RelogioSimulado) {
    const simulacao = new SimulacaoService(pool, relogio, cobranca);
    app.post('/api/relogio/avancar', async (req, res) => {
      const { dias } = z.object({ dias: z.number().int().min(1).max(366) }).parse(req.body);
      res.json({ agora: await simulacao.avancar(dias), simulado: true });
    });
  }
  if (existsSync(PASTA_WEB)) app.use(express.static(PASTA_WEB));

  app.use((req) => {
    throw new ErroHttp(404, 'rota_inexistente', `Não existe ${req.method} ${req.path}.`);
  });
  app.use(tratarErros);
  return { app, cobranca, assinaturas };
}
