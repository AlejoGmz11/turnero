import express, { Router } from 'express';
import { z } from 'zod';
import { badRequest, unauthorized } from '../../shared/errors.js';
import { parse, uuidParam } from '../../shared/http.js';
import { logger } from '../../shared/logger.js';
import { getPaymentProvider } from './provider.js';
import { approveMock, handlePayment } from './payments.service.js';

export const paymentsRouter = Router();

/**
 * Webhook de Mercado Pago. Se valida la firma, se consulta el pago al proveedor y se responde 200
 * aunque el pago no aplique (si no, Mercado Pago reintenta para siempre). Un error nuestro responde
 * 500 a propósito: así MP vuelve a intentar más tarde.
 */
paymentsRouter.post('/webhook', express.json({ limit: '20kb' }), async (req, res) => {
  const dataId = (req.query['data.id'] as string | undefined) ?? (req.body?.data?.id as string | number | undefined)?.toString();
  const type = (req.query['type'] as string | undefined) ?? (req.body?.type as string | undefined);
  const headers = { 'x-signature': req.header('x-signature'), 'x-request-id': req.header('x-request-id') };
  if (!getPaymentProvider().verifyWebhook(headers, dataId)) throw unauthorized('Firma inválida');
  if (type !== 'payment' || !dataId) {
    res.status(200).json({ ok: true, ignored: true });
    return;
  }
  const outcome = await handlePayment(dataId);
  logger.info('Webhook de pago', { paymentId: dataId, outcome });
  res.status(200).json({ ok: true, outcome });
});

/** Botón "Pagar" del checkout simulado (solo con PAYMENT_PROVIDER=mock). */
paymentsRouter.post('/mock/:id/approve', async (req, res) => {
  const { ref } = parse(z.object({ ref: z.string().min(5).max(80) }), req.body);
  if (getPaymentProvider().name !== 'mock') throw badRequest('NOT_AVAILABLE', 'El pago simulado está desactivado');
  res.json({ outcome: await approveMock(uuidParam(req, 'id'), ref) });
});
