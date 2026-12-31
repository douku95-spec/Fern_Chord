"use client";

import "./tokens.css";
import "./globals.css";

/** Only shown when the frame around the pages fails, so it uses nothing from it. */
export default function AppError() {
  return (
    <html lang="en" data-theme="dark">
      <body style={{ display: "grid", placeContent: "center", gap: "1rem", minHeight: "100dvh", padding: "2rem" }}>
        <title>Fern Chord stopped working</title>
        <h1>Fern Chord stopped working</h1>
        <p role="alert">Something went wrong while the app was drawn. Your songs are safe on this computer. Reload the app to go on.</p>
        <p>
          <button type="button" onClick={() => location.reload()} style={{ padding: "0.625rem 1rem", border: "1px solid var(--line-strong)", borderRadius: "12px" }}>
            Reload the app
          </button>
        </p>
      </body>
    </html>
  );
}
