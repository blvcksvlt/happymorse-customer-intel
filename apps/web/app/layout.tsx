import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import "@happymorse/design-system/product.css";

export const metadata: Metadata = {
  title: {
    default: "Happy Morse - Turn customer signals into features they love",
    template: "Happy Morse - %s",
  },
  description: "Happy Morse is a customer feedback workspace that helps product teams organize customer signals into issues and feature requests they can review and act on.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="cds--white" suppressHydrationWarning>
        <ClerkProvider taskUrls={{ "choose-organization": "/session-tasks/choose-organization" }} appearance={{
          variables: {
            colorPrimary: "#00a08a",
            colorPrimaryForeground: "#10231d",
            colorForeground: "#092f29",
            colorMutedForeground: "#45605a",
            colorBackground: "#ffffff",
            colorInput: "#f4f4f4",
            colorInputForeground: "#161616",
            colorDanger: "#da1e28",
            borderRadius: "0px",
            fontFamily: "IBM Plex Sans, Helvetica Neue, Arial, sans-serif",
            fontSize: "14px",
            spacing: "1rem",
          },
          elements: {
            cardBox: "hm-clerk-card-box",
            card: "hm-clerk-card",
            formButtonPrimary: "hm-clerk-primary",
            formFieldInput: "hm-clerk-input",
            socialButtonsBlockButton: "hm-clerk-social",
          },
        }}>{children}</ClerkProvider>
      </body>
    </html>
  );
}
