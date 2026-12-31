import type { ChartEvent, ChartInstrument } from "@fern/chart";
import { createContext, useContext } from "react";

export interface LeafActions {
  onChoose: (event: ChartEvent, extend: boolean) => void;
  onEdit: (event: ChartEvent) => void;
  onHideLane: (name: ChartInstrument["name"]) => void;
}

/** Kept apart from the workspace and never changed, so a new selection renders two leaves and not all of them. */
export const LeafContext = createContext<LeafActions>({ onChoose: () => {}, onEdit: () => {}, onHideLane: () => {} });

export const useLeafActions = () => useContext(LeafContext);
