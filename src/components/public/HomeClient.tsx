"use client";
import {
  Hero,
  ClinicIntro,
  TreatmentsSection,
  SpecialistsSection,
  GallerySection,
  ReviewsSection,
  FAQSection,
  ContactCta,
} from "./Clinic";
import type {
  SiteSettings,
  FAQData,
  ServiceData,
  SpecialistData,
  ReviewData,
} from "@/types";
interface Props {
  settings: SiteSettings;
  services: ServiceData[];
  specialists: SpecialistData[];
  reviews: ReviewData[];
  faqs: FAQData[];
}
export default function HomeClient({
  settings,
  services,
  specialists,
  reviews,
  faqs,
}: Props) {
  return (
    <>
      <Hero settings={settings} />
      <ClinicIntro settings={settings} />
      <TreatmentsSection services={services} />
      <SpecialistsSection specialists={specialists} />
      <GallerySection />
      <ReviewsSection reviews={reviews} />
      <FAQSection faqs={faqs} />
      <ContactCta />
    </>
  );
}
