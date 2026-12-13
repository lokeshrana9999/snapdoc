import type { FastifyInstance } from 'fastify';
import { Readable } from 'node:stream';
import { api, ExportRequestSchema, type ExportAccepted, type ExportJob } from '@snapdoc/contracts';
import { HttpError, parseDocId } from '../http.js';
import type { AppDeps } from '../ports.js';
import { DomainError } from '../services/errors.js';
import { exportedTitle, exportPdf, requestExport } from '../services/export.js';

const RECENT_LIMIT = 50;
const JOB_ID = /^[A-Za-z0-9-]{1,64}$/;

function parseJobId(raw: unknown): string {
  if (typeof raw !== 'string' || !JOB_ID.test(raw)) {
    throw new HttpError(400, 'invalid_job_id', 'Job id must be 1 to 64 letters, digits or dashes');
  }
  return raw;
}

function attachment(title: string) {
  const name = [...title.replace(/[\\/<>:"|?*\x00-\x1f\x7f]/g, '-').trim()].slice(0, 100).join('') || 'Guide';
  const ascii = name.replace(/[^ -~]/g, '_');
  const utf8 = encodeURIComponent(name).replace(/'/g, '%27');
  return 'attachment; filename="' + ascii + '.pdf"' + (ascii === name ? '' : "; filename*=UTF-8''" + utf8 + '.pdf');
}

export function exportRoutes(app: FastifyInstance, deps: AppDeps): void {
  const requireJob = (raw: unknown): ExportJob => {
    const id = parseJobId(raw);
    const job = deps.queue.get(id);
    if (!job) throw new DomainError('not_found', `No export job "${id}"`);
    return job;
  };

  app.post<{ Body: unknown }>(api.exports(), async (req, reply) => {
    const parsed = ExportRequestSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'invalid_body', 'Body must be {"docId": string, "force"?: boolean}');
    const job = await requestExport(deps, { docId: parsed.data.docId, force: parsed.data.force ?? false });
    const body: ExportAccepted = { jobId: job.id, job };
    return reply.status(202).send(body);
  });

  app.get<{ Querystring: { docId?: string } }>(api.exports(), async (req): Promise<ExportJob[]> => {
    const docId = req.query.docId === undefined ? undefined : parseDocId(req.query.docId);
    return deps.queue.recent(RECENT_LIMIT, docId);
  });

  app.get<{ Params: { id: string } }>('/api/exports/:id', async (req): Promise<ExportJob> => requireJob(req.params.id));

  app.get<{ Params: { id: string } }>('/api/exports/:id/pdf', async (req, reply) => {
    const { job, bytes } = await exportPdf(deps, parseJobId(req.params.id));
    reply
      .type('application/pdf')
      .header('Content-Disposition', attachment(exportedTitle(deps, job)))
      .header('Content-Length', bytes.length)
      .header('Cache-Control', 'private, max-age=31536000, immutable');
    if (job.pdfSha) reply.header('ETag', `"${job.pdfSha}"`);
    return reply.send(Readable.from([bytes]));
  });
}
