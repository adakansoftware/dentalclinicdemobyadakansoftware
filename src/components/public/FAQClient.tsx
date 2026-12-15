"use client";
import { useLang } from "@/context/LangContext";
import { t } from "@/lib/translations";
import PageHero from "@/components/shared/PageHero";
import { FAQSection, ContactCta } from "./Clinic";
import type { FAQData } from "@/types";
export default function FAQClient({ faqs }: { faqs: FAQData[] }) {
  const { lang } = useLang();
  return (
    <>
      <PageHero
        title={t("faq", "title", lang)}
        subtitle={t("faq", "subtitle", lang)}
      />
      {faqs.length ? (
        <FAQSection faqs={faqs} />
      ) : (
        <p className="section-shell py-16">
          {lang === "tr" ? "Henüz kayıt yok." : "No entries yet."}
        </p>
      )}
      <ContactCta />
    </>
  );
}
