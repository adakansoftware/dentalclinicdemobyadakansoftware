"use client";
import { useLang } from "@/context/LangContext";
import { t } from "@/lib/translations";
import PageHero from "@/components/shared/PageHero";
import { TreatmentsSection, ContactCta } from "./Clinic";
import type { ServiceData } from "@/types";
export default function ServicesClient({
  services,
}: {
  services: ServiceData[];
}) {
  const { lang } = useLang();
  return (
    <>
      <PageHero
        title={t("services", "title", lang)}
        subtitle={t("services", "subtitle", lang)}
      />
      {services.length ? (
        <TreatmentsSection services={services} />
      ) : (
        <p className="section-shell py-16">
          {lang === "tr" ? "Henüz kayıt yok." : "No entries yet."}
        </p>
      )}
      <ContactCta />
    </>
  );
}
