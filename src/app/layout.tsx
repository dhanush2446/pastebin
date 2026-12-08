import type { Metadata } from "next";
import { InteractiveCursor } from "@/components/InteractiveCursor";
import "./globals.css";

export const metadata: Metadata = {
  title: "Pastebin-Lite — Ephemeral Text & Code Sharing",
  description:
    "Create shareable text pastes with atomic view-count limits and TTL expiration.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        <div className="bg-backdrop" aria-hidden="true">
          <div className="aurora-orb aurora-orb-1" />
          <div className="aurora-orb aurora-orb-2" />
          <div className="aurora-orb aurora-orb-3" />
        </div>
        <div className="bg-grid" aria-hidden="true" />
        <div className="bg-noise" aria-hidden="true" />
        <InteractiveCursor />
        <div className="app-shell">
          {children}
          <footer className="footer-note">
            Pastebin-Lite · Atomic Persistence &amp; Safe Server Rendering
          </footer>
        </div>
      </body>
    </html>
  );
}
