import type { Metadata } from "next";
import { Library } from "../../components/shell/Library.tsx";

export const metadata: Metadata = { title: "Library" };

export default function Page() {
  return <Library />;
}
