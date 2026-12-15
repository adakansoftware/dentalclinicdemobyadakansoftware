import { Header, Footer } from "@/components/public/Clinic";
import "@fontsource-variable/manrope";
import "@fontsource/bodoni-moda/400.css";
import "@fontsource/bodoni-moda/400-italic.css";
import "./clinic.css";
import type { ReactNode } from "react";
import { getSiteSettings } from "@/lib/settings";
import { buildPublicPageMetadata } from "@/lib/seo";
import { LangProvider } from "@/context/LangContext";

import ConversionDock from "@/components/public/ConversionDock";
import type { Metadata } from "next";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSiteSettings();
  return await buildPublicPageMetadata({
    settings,
    title: settings.seoTitleTr,
    description: settings.seoDescTr,
    path: "/",
  });
}

export default async function PublicLayout({
  children,
}: {
  children: ReactNode;
}) {
  const settings = await getSiteSettings();
  return (
    <LangProvider>
      <div className="public-shell clinic min-h-screen">
        <Header settings={settings} />
        <main>{children}</main>
        <ConversionDock settings={settings} />
        <Footer settings={settings} />
      </div>
    </LangProvider>
  );
}
