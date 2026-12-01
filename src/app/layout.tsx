import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Cently — Private Personal Cash Flow & Subscriptions",
  description:
    "Free self-hosted Rocket Money alternative powered by Plaid. Track monthly income, spending, net gain/loss, budgets, and recurring bills locally.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body
        suppressHydrationWarning
        className="bg-[#080c14] text-slate-100 antialiased selection:bg-emerald-500/30 selection:text-emerald-200"
      >
        {children}
      </body>
    </html>
  );
}
