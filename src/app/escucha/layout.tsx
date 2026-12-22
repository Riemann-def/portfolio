import type { Metadata, Viewport } from "next";
import "./escucha.css";

export const metadata: Metadata = {
  title: "Escucha",
  description: null,
  robots: {
    index: false,
    follow: false,
    noarchive: true,
    noimageindex: true,
    googleBot: { index: false, follow: false, noimageindex: true },
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#050506",
};

export default function EscuchaLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
