import { Router } from 'express';
import type { Pool } from 'pg';
import { idSchema } from '../../shared/id.js';
import {
  cancelamentoSchema,
  filtrosSchema,
  novaAssinaturaSchema,
  novoPlanoSchema,
  trocaCartaoSchema,
} from './assinaturas-schema.js';
import type { AssinaturasService } from './assinaturas-service.js';
import { buscarAssinatura, calcularMetricas, listarAssinaturas } from './consultas.js';

export function rotasAssinaturas(servico: AssinaturasService, pool: Pool): Router {
  const rotas = Router();
  rotas.get('/planos', async (_req, res) => {
    res.json(await servico.listarPlanos());
  });
  rotas.post('/planos', async (req, res) => {
    res.status(201).json(await servico.criarPlano(novoPlanoSchema.parse(req.body)));
  });
  rotas.get('/assinaturas', async (req, res) => {
    res.json(await listarAssinaturas(pool, filtrosSchema.parse(req.query).status));
  });
  rotas.post('/assinaturas', async (req, res) => {
    res.status(201).json(await servico.assinar(novaAssinaturaSchema.parse(req.body)));
  });
  rotas.get('/assinaturas/:id', async (req, res) => {
    res.json(await buscarAssinatura(pool, idSchema.parse(req.params).id));
  });
  rotas.post('/assinaturas/:id/cancelar', async (req, res) => {
    const { imediato } = cancelamentoSchema.parse(req.body ?? {});
    res.json(await servico.cancelar(idSchema.parse(req.params).id, imediato));
  });
  rotas.post('/assinaturas/:id/manter', async (req, res) => {
    res.json(await servico.manter(idSchema.parse(req.params).id));
  });
  rotas.put('/assinaturas/:id/cartao', async (req, res) => {
    res.json(await servico.trocarCartao(idSchema.parse(req.params).id, trocaCartaoSchema.parse(req.body).cartao));
  });
  rotas.get('/metricas', async (_req, res) => {
    res.json(await calcularMetricas(pool));
  });
  return rotas;
}
