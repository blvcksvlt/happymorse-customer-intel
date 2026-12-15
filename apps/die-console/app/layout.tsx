import type { Metadata } from "next";
import "@happymorse/design-system/die-app.css";

export const metadata: Metadata = {
  title: "DIE (Decision Intelligence Engine) — Happy Morse",
  description: "Private Decision Intelligence Engine administration.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body className="cds--white">{children}</body></html>;
}
