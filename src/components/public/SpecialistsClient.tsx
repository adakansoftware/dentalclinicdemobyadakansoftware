"use client";
import { useLang } from "@/context/LangContext";
import { t } from "@/lib/translations";
import PageHero from "@/components/shared/PageHero";
import { SpecialistsSection, ContactCta } from "./Clinic";
import type { SpecialistData } from "@/types";
export default function SpecialistsClient({
  specialists,
}: {
  specialists: SpecialistData[];
}) {
  const { lang } = useLang();
  return (
    <>
      <PageHero
        title={t("specialists", "title", lang)}
        subtitle={t("specialists", "subtitle", lang)}
      />
      {specialists.length ? (
        <SpecialistsSection specialists={specialists} />
      ) : (
        <p className="section-shell py-16">
          {lang === "tr" ? "Henüz kayıt yok." : "No entries yet."}
        </p>
      )}
      <ContactCta />
    </>
  );
}
