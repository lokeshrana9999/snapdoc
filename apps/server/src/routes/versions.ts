import type { FastifyInstance } from 'fastify';
import { CreateVersionRequestSchema, type CreateVersionResponse } from '@snapdoc/contracts';
import { HttpError, parseDocId } from '../http.js';
import type { Deps } from '../ports.js';
import { createVersion, getVersionDetail, listVersions, restoreVersion } from '../services/versions.js';

/** Version ids are UUIDs; anything else is refused before it reaches the store. */
function parseVersionId(raw: unknown): string {
  if (typeof raw !== 'string' || !/^[0-9a-f-]{8,64}$/i.test(raw)) {
    throw new HttpError(400, 'invalid_version_id', 'Version id is not valid');
  }
  return raw;
}

export function versionRoutes(app: FastifyInstance, deps: Deps): void {
  type Doc = { Params: { id: string } };
  type Version = { Params: { id: string; vid: string } };

  app.get<Doc>('/api/docs/:id/versions', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return listVersions(deps, parseDocId(req.params.id));
  });

  app.post<Doc & { Body: unknown }>('/api/docs/:id/versions', async (req, reply) => {
    const id = parseDocId(req.params.id);
    const parsed = CreateVersionRequestSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'invalid_body', 'Body must be {"kind": "auto" | "manual", "label"?: string}');
    const body: CreateVersionResponse = createVersion(deps, id, parsed.data);
    return reply.status(body.created ? 201 : 200).send(body);
  });

  app.get<Version>('/api/docs/:id/versions/:vid', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return getVersionDetail(deps, parseDocId(req.params.id), parseVersionId(req.params.vid));
  });

  app.post<Version>('/api/docs/:id/versions/:vid/restore', async (req) =>
    restoreVersion(deps, parseDocId(req.params.id), parseVersionId(req.params.vid)),
  );
}
