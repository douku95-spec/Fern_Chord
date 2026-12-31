import { flac, route } from "../../../../../../../server/http.ts";

type Params = { id: string; track: string; index: string };

/** `?v=` is the ETag of /playback, which changes with each analysis. */
export const GET = route<Params>(async (service, request, { id, track, index }) => {
  const chunk = await service.chunk(id, track, index);
  const version = new URL(request.url).searchParams.get("v");
  return flac(request, chunk, version !== null && version === chunk.playback);
});
