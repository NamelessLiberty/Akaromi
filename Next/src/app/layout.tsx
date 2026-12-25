import { readFileSync } from "node:fs"
import { Suspense } from "react"
import type { Metadata } from "next"
import { AppMenu, UserMenu } from "@NamelessLiberty/eleuthia-lib/react"
import { AppProviders } from "../components/app-providers"
import { AppSidebar, AppSidebarProvider, LanguageProvider, SidebarInset, ThemeProvider } from "@NamelessLiberty/hephaestus"
import { sidebarConfig } from "../config/sidebar"
import "./globals.css"

const appConfig = JSON.parse(readFileSync("../akaromi.json", "utf-8")) as {
  next: { port: number }
}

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
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" data-theme="amoled" suppressHydrationWarning className="h-full font-sans antialiased">
      <body className="flex min-h-full flex-col">
        <ThemeProvider>
          <LanguageProvider>
            <AppProviders isDev={process.env.BUN_ENV === "development"}>
              <AppSidebarProvider initialConfig={sidebarConfig}>
                <Suspense>
                  <AppSidebar
                    header={<AppMenu currentAppId="akaromi" />}
                    footer={<UserMenu />}
                    hiddenRoutes={["/login", "/register", "/oauth"]}
                  />
                </Suspense>
                <SidebarInset className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">{children}</SidebarInset>
              </AppSidebarProvider>
            </AppProviders>
          </LanguageProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
