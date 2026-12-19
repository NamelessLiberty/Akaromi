import type { Metadata } from "next";
import appConfig from "../../../akaromi.json";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("http://localhost:" + appConfig.next.port),
  title: {
    default: "Akaromi",
    template: "Akaromi | %s",
  },
  description: "Self hosted end-to-end encrypted password manager",
  applicationName: "Akaromi",
  manifest: "/site.webmanifest",
  icons: {
    icon: "/favicon.ico",
    apple: "/apple-icon.png",
  },
  openGraph: {
    title: "Akaromi",
    description: "Self hosted end-to-end encrypted password manager",
    type: "website",
    images: [{ url: "/logo.png", width: 512, height: 512, alt: "Akaromi" }],
  },
  twitter: {
    card: "summary",
    title: "Akaromi",
    description: "Self hosted end-to-end encrypted password manager",
    images: ["/logo.png"],
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased font-sans">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
