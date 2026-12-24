import { json, readJson, route } from "../../../../../server/http.ts";

type Params = { id: string };

export const GET = route<Params>(async (service, _request, { id }) => json(await service.edits(id)));

export const PUT = route<Params>(async (service, request, { id }) => json({ revision: await service.saveEdits(id, await readJson(request)) }));
