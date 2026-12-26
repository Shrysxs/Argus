"use client";

export default function GlobalError({ unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  return (
    <html lang="en">
    <body style={{ fontFamily: "system-ui, sans-serif", background: "#F6F5F2", color: "#141414", display: "grid", placeItems: "center", minHeight: "100svh", margin: 0 }}>
        <div style={{ textAlign: "center", padding: 24 }}>
          <h1 style={{ fontSize: 24 }}>Argus is temporarily unavailable</h1>
          <p style={{ color: "#63625C", fontSize: 14 }}>Please try again in a moment.</p>
          <button onClick={unstable_retry} style={{ marginTop: 16, padding: "8px 16px", background: "#141414", color: "#F6F5F2", border: 0, borderRadius: 4, cursor: "pointer" }}>
            Retry
          </button>
        </div>
      </body>
    </html>
  );
}
