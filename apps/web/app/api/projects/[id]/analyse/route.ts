import { json, route } from "../../../../../server/http.ts";

export const POST = route<{ id: string }>(async (service, _request, { id }) => json({ project: await service.analyse(id) }, 202));

export const DELETE = route<{ id: string }>(async (service, _request, { id }) => json({ project: await service.stopAnalysis(id) }));
