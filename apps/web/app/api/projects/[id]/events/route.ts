import { eventStream, route } from "../../../../../server/http.ts";

export const GET = route<{ id: string }>(async (service, request, { id }) => eventStream(await service.events(id, request.signal)));
