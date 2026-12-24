import { jsonFile, route } from "../../../../../server/http.ts";

export const GET = route<{ id: string }>(async (service, request, { id }) => jsonFile(request, await service.result(id, "playback")));
