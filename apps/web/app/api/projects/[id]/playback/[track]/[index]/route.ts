import { flac, route } from "../../../../../../../server/http.ts";

type Params = { id: string; track: string; index: string };

export const GET = route<Params>(async (service, _request, { id, track, index }) => flac(await service.chunk(id, track, index)));
