import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

const site = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");
const description = "Event telemetry in time-partitioned PostgreSQL: latency percentiles, error rates and saved SQL for your APIs.";

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: "PulseLake: API telemetry you can question in SQL", template: "%s | PulseLake" },
  description,
  openGraph: { type: "website", locale: "en_US", siteName: "PulseLake", description },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
