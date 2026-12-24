import { json, readJson, route } from "../../../../server/http.ts";

type Params = { id: string };

export const GET = route<Params>(async (service, _request, { id }) => json({ project: await service.get(id) }));

export const PATCH = route<Params>(async (service, request, { id }) => json({ project: await service.change(id, await readJson(request)) }));

export const DELETE = route<Params>(async (service, _request, { id }) => {
  await service.remove(id);
  return new Response(null, { status: 204 });
});
