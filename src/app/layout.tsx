import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Editorial Desk", template: "%s · Editorial Desk" },
  description: "Personal LinkedIn research, writing and publishing desk.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
