"use client";

import { useEffect } from "react";
import { Problem } from "../components/shell/Problem.tsx";

export default function PageError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => console.error(error), [error]);
  return <Problem title="This page stopped working" what="Something went wrong while it was drawn. Your songs are safe on this computer." next="Try again, or reload the page." onRetry={reset} />;
}
