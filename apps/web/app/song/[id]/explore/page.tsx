import type { Metadata } from "next";
import { ExplorePage } from "../../../../components/workspace/explore/ExplorePage.tsx";

export const metadata: Metadata = { title: "Explore" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ExplorePage key={id} id={id} />;
}
