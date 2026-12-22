import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { PrivacyProvider } from "@/components/PrivacyProvider";
import { ConfirmProvider } from "@/components/ConfirmProvider";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Cently — Private Personal Cash Flow & Subscriptions",
  description:
    "Free self-hosted Rocket Money alternative powered by Plaid. Track monthly income, spending, net gain/loss, budgets, goals, and recurring bills locally or in the cloud.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/icon.svg",
    apple: "/icon.svg",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Cently",
  },
};

export const viewport: Viewport = {
  themeColor: "#f6f8fc",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var p=localStorage.getItem("cently_privacy_mode");if(p==="1"||p==="true"){document.documentElement.dataset.privacy="1";}}catch(e){}`,
          }}
        />
      </head>
      <body
        suppressHydrationWarning
        className="bg-[#f6f8fc] text-slate-900 antialiased selection:bg-emerald-500/20 selection:text-emerald-900"
      >
        <PrivacyProvider>
          <ConfirmProvider>{children}</ConfirmProvider>
        </PrivacyProvider>
      </body>
    </html>
  );
}
