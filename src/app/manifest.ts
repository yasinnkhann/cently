import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Cently — Private Personal Finance",
    short_name: "Cently",
    description:
      "Private, free personal cash flow, budgets, recurring bills, goals, and net worth tracker powered by Plaid.",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f8fc",
    theme_color: "#f6f8fc",
    orientation: "portrait-primary",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
      {
        src: "/icon-maskable.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "maskable",
      },
    ],
  };
}
