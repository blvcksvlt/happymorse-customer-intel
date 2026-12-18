import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Happy Morse for Jira",
  description: "The service behind Happy Morse for Jira: it turns customer feedback in Jira into ranked customer problems, decisions and Jira work.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif", color: "#172b4d", background: "#ffffff" }}>
        {children}
      </body>
    </html>
  );
}
