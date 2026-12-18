// This server only runs the API behind the Happy Morse Forge app. People use Happy Morse inside Jira.
export default function Home() {
  return (
    <main style={{ maxWidth: 640, margin: "0 auto", padding: "96px 24px", lineHeight: 1.5 }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/happy-morse-logo.png" alt="" width={48} height={48} />
      <h1 style={{ fontSize: 28, margin: "16px 0 8px" }}>Happy Morse for Jira</h1>
      <p style={{ color: "#44546f", margin: 0 }}>
        Happy Morse turns customer feedback in Jira into ranked customer problems, decisions and Jira work. Open it in Jira from Apps → Happy Morse.
      </p>
    </main>
  );
}
