import { json, route } from "../../../../../server/http.ts";

export const POST = route<{ id: string }>(async (service, _request, { id }) => json({ project: await service.retry(id) }, 202));
