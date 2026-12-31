import type { Metadata } from "next";
import { Problem } from "../components/shell/Problem.tsx";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return <Problem title="This page does not exist" what="The address may be old or mistyped." next="Your songs are on Home and in the library." />;
}
