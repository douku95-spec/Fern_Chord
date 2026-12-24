import { Workspace } from "../components/Workspace.tsx";
import { understory } from "../fixtures/understory.ts";

export default function Page() {
  return <Workspace song={understory} />;
}
