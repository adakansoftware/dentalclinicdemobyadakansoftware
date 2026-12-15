"use client";
import { useLang } from "@/context/LangContext";
import PageHero from "@/components/shared/PageHero";
import { ClinicIntro, GallerySection, ContactCta } from "./Clinic";
import type { SiteSettings } from "@/types";
export default function AboutClient({ settings }: { settings: SiteSettings }) {
  const { lang } = useLang();
  return (
    <>
      <PageHero
        title={lang === "tr" ? settings.aboutTitleTr : settings.aboutTitleEn}
      />
      <ClinicIntro settings={settings} />
      <GallerySection />
      <ContactCta />
    </>
  );
}
