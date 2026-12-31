import { json, route } from "../../../server/http.ts";

export const dynamic = "force-dynamic";

export const GET = route(async (service) => json({ projects: await service.list() }));

export const POST = route(async (service, request) => {
  const { project, isNew } = await service.add(request);
  return json({ project }, isNew ? 201 : 200);
});
