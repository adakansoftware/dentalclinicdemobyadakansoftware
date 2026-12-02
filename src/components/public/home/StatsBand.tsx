"use client";

import TrustStrip from "@/components/shared/TrustStrip";
import StatsCounter from "@/components/shared/StatsCounter";

interface Props {
  lang: "tr" | "en";
  stats: { serviceCount: number; specialistCount: number; reviewCount: number };
}

export default function StatsBand({ lang, stats }: Props) {
  const trustStrip = [
    lang === "tr" ? "Steril klinik ortamı" : "Sterile clinical environment",
    lang === "tr" ? "Uzman hekim kadrosu" : "Specialist team",
    lang === "tr" ? "Hızlı iletişim" : "Responsive communication",
    lang === "tr" ? "Şeffaf bilgilendirme" : "Transparent guidance",
  ];

  const statItems = [
    { value: stats.specialistCount, suffix: "+", label: lang === "tr" ? "Uzman Hekim" : "Specialists" },
    { value: stats.serviceCount, suffix: "+", label: lang === "tr" ? "Tedavi Alanı" : "Treatment Areas" },
    { value: stats.reviewCount, suffix: "+", label: lang === "tr" ? "Hasta Yorumu" : "Patient Reviews" },
  ];

  return (
    <>
      <TrustStrip items={trustStrip} />

      <section className="footer-band">
        <div className="section-shell grid gap-8 py-14 sm:grid-cols-3 md:py-16">
          {statItems.map((stat) => (
            <StatsCounter key={stat.label} value={stat.value} suffix={stat.suffix} label={stat.label} />
          ))}
        </div>
      </section>
    </>
  );
}
