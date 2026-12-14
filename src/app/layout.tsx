import type { Metadata, Viewport } from "next";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#1e1b18",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://ecosistema.laterradegliaranci.it"),
  title: "Ecosistema | La Terra degli Aranci",
  description: "Area Clienti, Contratti e Presentazioni Ufficiali di Villa La Terra degli Aranci",
  appleWebApp: {
    capable: true,
    title: "La Terra degli Aranci",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/icon.png", type: "image/png" },
      { url: "/favicon.png", type: "image/png" },
    ],
    apple: [
      { url: "/apple-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="it">
      <body style={{ margin: 0, padding: 0 }}>
        {children}
      </body>
    </html>
  );
}
