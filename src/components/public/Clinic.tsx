"use client";
import { useEffect, useState } from "react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import Link from "@/components/shared/LocaleLink";
import { useLang } from "@/context/LangContext";
import type {
  SiteSettings,
  FAQData,
  ServiceData,
  SpecialistData,
  ReviewData,
} from "@/types";
import { getServiceImage } from "@/lib/service-images";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Menu,
  Phone,
  X,
} from "lucide-react";
const navItems: [string, string, string][] = [
  ["Ana Sayfa", "Home", "/"],
  ["Kliniğimiz", "Our Clinic", "/about"],
  ["Tedavilerimiz", "Treatments", "/services"],
  ["Hekimlerimiz", "Our Team", "/specialists"],
  ["Hasta Yorumları", "Patient Stories", "/reviews"],
  ["İletişim", "Contact", "/contact"],
];

function Brand({
  settings,
  inverse = false,
}: {
  settings: SiteSettings;
  inverse?: boolean;
}) {
  const { lang } = useLang();
  const name = (lang === "en" && settings.clinicNameEn) || settings.clinicName;
  const [first, ...rest] = name.split(" ");
  return (
    <Link
      href="/"
      className={`brand ${inverse ? "brand-inverse" : ""}`}
      aria-label={name}
    >
      {settings.logoUrl ? (
        <Image
          src={settings.logoUrl}
          unoptimized
          width={150}
          height={46}
          alt={name}
          className="max-h-12 object-contain"
        />
      ) : (
        <>
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="brand-copy">
            <strong>{first}</strong>
            <small>{rest.join(" ")}</small>
          </span>
        </>
      )}
    </Link>
  );
}

export function Header({ settings }: { settings: SiteSettings }) {
  const { lang: language, toggleLang: toggleLanguage } = useLang();
  const english = language === "en";
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 36);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <header
      className={`site-header ${scrolled || open || (path !== "/" && path !== "/en") ? "is-scrolled" : ""}`}
    >
      <div className="header-inner">
        <Brand settings={settings} />
        <nav
          className="desktop-nav"
          aria-label={english ? "Main navigation" : "Ana navigasyon"}
        >
          {navItems.map(([tr, en, href]) => (
            <Link href={href} key={href}>
              {english ? en : tr}
            </Link>
          ))}
        </nav>
        <div className="header-actions">
          <button
            className="language-switch"
            aria-label={
              english
                ? "Switch language to Turkish"
                : "Switch language to English"
            }
            onClick={toggleLanguage}
          >
            {english ? "EN" : "TR"} <span>/</span> {english ? "TR" : "EN"}
          </button>
          <Link
            className="button button-gold header-appointment"
            href="/appointment"
          >
            {english ? "Book a Visit" : "Randevu Al"} <ArrowUpRight size={15} />
          </Link>
          <button
            className="menu-toggle"
            onClick={() => setOpen(!open)}
            aria-label={
              open
                ? english
                  ? "Close menu"
                  : "Menüyü kapat"
                : english
                  ? "Open menu"
                  : "Menüyü aç"
            }
            aria-expanded={open}
          >
            {open ? <X /> : <Menu />}
          </button>
        </div>
      </div>
      {open && (
        <div className="mobile-menu">
          <nav aria-label={english ? "Mobile navigation" : "Mobil navigasyon"}>
            {navItems.map(([tr, en, href]) => (
              <Link href={href} key={href} onClick={() => setOpen(false)}>
                {english ? en : tr}
                <ArrowUpRight size={17} />
              </Link>
            ))}
          </nav>
          <div className="mobile-menu-bottom">
            <button onClick={toggleLanguage}>
              {english ? "EN / TR" : "TR / EN"}
            </button>
            <a href={`tel:${settings.phone.replace(/\s/g, "")}`}>
              <Phone size={16} /> {settings.phone}
            </a>
          </div>
        </div>
      )}
    </header>
  );
}

function Eyebrow({
  children,
  light = false,
}: {
  children: React.ReactNode;
  light?: boolean;
}) {
  return (
    <p className={`eyebrow ${light ? "eyebrow-light" : ""}`}>
      <span />
      {children}
    </p>
  );
}

export function Hero({ settings }: { settings: SiteSettings }) {
  const { lang: language } = useLang();
  const english = language === "en";
  const [slide, setSlide] = useState(0);
  const images = [
    "/clinic-hero.webp",
    "/clinic-interior.webp",
    "/images/editorial/clinic-interior.jpg",
  ];
  const titles = english
    ? [
        "A thoughtful touch\nfor every smile.",
        "A place to feel\nat ease.",
        "A personal approach\nin every detail.",
      ]
    : [
        "Gülüşünüze\nÖzenle Dokunuyoruz.",
        "Kendinizi iyi\nhissedeceğiniz bir yer.",
        "Her ayrıntıda\nkişisel bir yaklaşım.",
      ];
  return (
    <section className="hero" aria-label={settings.clinicName}>
      <div
        className="hero-image"
        style={{
          backgroundImage: `linear-gradient(90deg, rgba(11,27,50,.80) 0%, rgba(11,27,50,.42) 46%, rgba(11,27,50,.04) 100%), url('${images[slide]}')`,
        }}
      />
      <div className="hero-content">
        <Eyebrow light>
          {(english && settings.clinicNameEn) || settings.clinicName}
        </Eyebrow>
        <h1>
          {(
            (slide === 0 &&
              (english ? settings.heroTitleEn : settings.heroTitleTr)) ||
            titles[slide]
          )
            .split("\n")
            .map((line) => (
              <span key={line}>{line}</span>
            ))}
        </h1>
        <p>{english ? settings.heroSubtitleEn : settings.heroSubtitleTr}</p>
        <div className="hero-actions">
          <Link className="button button-gold" href="/appointment">
            {english ? "Book a Visit" : "Randevu Al"} <ArrowUpRight size={16} />
          </Link>
          <Link href="/about" className="button button-glass">
            {english ? "Discover Our Clinic" : "Kliniğimizi Keşfedin"}{" "}
            <ArrowRight size={16} />
          </Link>
        </div>
      </div>
      <div className="hero-bottom">
        <span className="hero-location">{settings.phone}</span>
        <div className="hero-controls">
          <span className="slide-count">
            <b>0{slide + 1}</b> <i /> 03
          </span>
          <div className="progress-track">
            <i style={{ width: `${((slide + 1) / 3) * 100}%` }} />
          </div>
          <button
            aria-label={english ? "Previous image" : "Önceki görsel"}
            onClick={() => setSlide((slide + 2) % 3)}
          >
            <ArrowLeft size={17} />
          </button>
          <button
            aria-label={english ? "Next image" : "Sonraki görsel"}
            onClick={() => setSlide((slide + 1) % 3)}
          >
            <ArrowRight size={17} />
          </button>
        </div>
      </div>
      <a href="#clinic" className="hero-scroll">
        {english ? "SCROLL TO EXPLORE" : "AŞAĞI KAYDIR"} <ArrowDown size={13} />
      </a>
    </section>
  );
}

export function ClinicIntro({ settings }: { settings: SiteSettings }) {
  const english = useLang().lang === "en";
  return (
    <section className="section intro-section" id="clinic">
      <div className="intro-art">
        <Image
          width={960}
          height={720}
          unoptimized
          className="intro-main-image"
          src="/clinic-interior.webp"
          alt={
            english
              ? "Sunlit treatment room at Adakan Dental"
              : "Adakan Dental kliniğinde gün ışığı alan tedavi odası"
          }
        />
        <div className="intro-detail">
          <Image
            width={960}
            height={720}
            unoptimized
            src="/clinic-hero.webp"
            alt={
              english
                ? "Marble reception at the clinic"
                : "Kliniğin mermer resepsiyon alanı"
            }
          />
          <span>ADAKAN DENTAL</span>
        </div>
        <span className="image-caption">
          {english
            ? "Every detail is considered for a calm experience."
            : "Mekânın her ayrıntısı, huzurlu bir deneyim için düşünüldü."}
        </span>
      </div>
      <div className="intro-copy">
        <Eyebrow>
          {english ? "ABOUT ADAKAN DENTAL" : "ADAKAN DENTAL HAKKINDA"}
        </Eyebrow>
        <h2>
          {english ? (
            <>
              A personal
              <br />
              <em>approach to every smile.</em>
            </>
          ) : (
            <>
              Her gülüşe,
              <br />
              <em>kişisel bir yaklaşım.</em>
            </>
          )}
        </h2>
        <p className="lead">
          {english
            ? "We see dentistry as a personal experience shaped by expertise, trust, and genuine care."
            : "Diş hekimliğini; uzmanlık, güven ve insana duyulan özenin bir araya geldiği kişisel bir deneyim olarak görüyoruz."}
        </p>
        <p>{english ? settings.aboutTextEn : settings.aboutTextTr}</p>
        <Link href="/about" className="text-link">
          {english ? "Get to know our clinic" : "Kliniğimizi yakından tanıyın"}{" "}
          <ArrowRight size={16} />
        </Link>
        <div className="intro-signature">
          <span className="signature-mark">A</span>
          <div>
            <strong>
              {english ? "Thoughtful. Always." : "Özenle. Her zaman."}
            </strong>
            <small>
              {english
                ? "THE ADAKAN DENTAL PHILOSOPHY"
                : "ADAKAN DENTAL FELSEFESİ"}
            </small>
          </div>
        </div>
      </div>
    </section>
  );
}

export function TreatmentsSection({ services }: { services: ServiceData[] }) {
  const english = useLang().lang === "en";
  const [active, setActive] = useState(0);
  const treatments = services.map((service) => ({
    id: service.id,
    slug: service.slug,
    title: (english && service.nameEn) || service.nameTr,
    description: (english && service.shortDescEn) || service.shortDescTr,
    image: service.imageUrl || getServiceImage(service.slug),
  }));
  const current = treatments[active] ?? treatments[0];
  if (!current) return null;
  const currentName = current.title;
  return (
    <section className="section treatments-section">
      <div className="section-heading">
        <div>
          <Eyebrow>{english ? "OUR TREATMENTS" : "TEDAVİLERİMİZ"}</Eyebrow>
          <h2>
            {english ? (
              <>
                The right care
                <br />
                <em>for your health.</em>
              </>
            ) : (
              <>
                Sağlığınız için
                <br />
                <em>doğru yaklaşım.</em>
              </>
            )}
          </h2>
        </div>
        <p>
          {english ? (
            <>
              Every treatment begins by listening.
              <br />
              Together, we consider the options that suit you.
            </>
          ) : (
            <>
              Her tedavi, sizi dinlemekle başlar.
              <br />
              İhtiyaçlarınıza uygun seçenekleri birlikte değerlendiriyoruz.
            </>
          )}
        </p>
      </div>
      <div className="treatment-showcase">
        <div className="treatment-photo">
          <Image
            width={960}
            height={720}
            unoptimized
            key={current.slug}
            src={current.image}
            alt={
              english
                ? `Clinic setting for ${currentName}`
                : `${current.title} için klinik ortamı`
            }
          />
          <div className="photo-index">AD / 0{active + 1}</div>
          <div className="treatment-photo-copy">
            <span>ADAKAN DENTAL</span>
            <strong>{currentName}</strong>
          </div>
        </div>
        <div className="treatment-index">
          <div className="treatment-index-top">
            <span>{english ? "AREAS OF CARE" : "UZMANLIK ALANLARIMIZ"}</span>
            <span>01 — {String(treatments.length).padStart(2, "0")}</span>
          </div>
          {treatments.map((item, i) => (
            <button
              key={item.slug}
              className={`treatment-row ${active === i ? "active" : ""}`}
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onClick={() => setActive(i)}
            >
              <span className="treatment-number">0{i + 1}</span>
              <span className="treatment-name">{item.title}</span>
              <ArrowUpRight size={17} />
            </button>
          ))}
          <p className="treatment-description">{current.description}</p>
          <Link className="text-link" href={`/services/${current.slug}`}>
            {english ? "Explore treatment" : "Tedavi hakkında"}{" "}
            <ArrowRight size={15} />
          </Link>
          <Link
            className="text-link"
            href={`/appointment?service=${current.id}`}
          >
            {english ? "Book a visit" : "Randevu al"} <ArrowUpRight size={15} />
          </Link>
        </div>
      </div>
    </section>
  );
}

export function SpecialistsSection({
  specialists,
}: {
  specialists: SpecialistData[];
}) {
  const english = useLang().lang === "en";
  if (!specialists.length) return null;
  return (
    <section className="section specialists-section">
      <div className="section-heading">
        <div>
          <Eyebrow>{english ? "OUR CLINICIANS" : "HEKİMLERİMİZ"}</Eyebrow>
          <h2>
            {english ? (
              <>
                Expertise, <em>with care.</em>
              </>
            ) : (
              <>
                Uzmanlık, <em>özenle.</em>
              </>
            )}
          </h2>
        </div>
        <Link href="/specialists" className="text-link">
          {english ? "Meet the team" : "Tüm hekimlerimiz"}{" "}
          <ArrowRight size={16} />
        </Link>
      </div>
      <div className="specialist-grid">
        {specialists.map((doctor, i) => (
          <article className="specialist-card" key={doctor.slug}>
            <Link href={`/specialists/${doctor.slug}`}>
              <div className="specialist-image">
                <Image
                  width={960}
                  height={720}
                  unoptimized
                  src={doctor.photoUrl || "/clinic-interior.webp"}
                  alt={`${(english && doctor.nameEn) || doctor.nameTr}, ${(english && doctor.titleEn) || doctor.titleTr}`}
                />
                <span className="specialist-index">0{i + 1}</span>
                <span className="specialist-open">
                  <ArrowUpRight />
                </span>
              </div>
              <div className="specialist-info">
                <div>
                  <h3>{(english && doctor.nameEn) || doctor.nameTr}</h3>
                  <p>{(english && doctor.titleEn) || doctor.titleTr}</p>
                </div>
                <ArrowRight size={16} />
              </div>
            </Link>
            <Link
              className="text-link"
              href={`/appointment?specialist=${doctor.id}`}
            >
              {english ? "Book a visit" : "Randevu al"}{" "}
              <ArrowUpRight size={15} />
            </Link>
          </article>
        ))}
      </div>
    </section>
  );
}

export function GallerySection() {
  const english = useLang().lang === "en";
  const [selected, setSelected] = useState<number | null>(null);
  useEffect(() => {
    if (selected === null) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [selected]);
  const labels = english
    ? ["Reception", "Treatment rooms", "Clinic details"]
    : ["Karşılama alanı", "Tedavi odaları", "Klinikten detaylar"];
  const images = [
    { src: "/clinic-hero.webp", label: labels[0] },
    { src: "/clinic-interior.webp", label: labels[1] },
    { src: "/images/editorial/clinic-interior.jpg", label: labels[2] },
  ];
  return (
    <section className="gallery-section">
      <div className="gallery-head">
        <div>
          <Eyebrow light>{english ? "OUR SPACE" : "MEKÂNIMIZ"}</Eyebrow>
          <h2>
            {english ? (
              <>
                An atmosphere
                <br />
                <em>that feels good.</em>
              </>
            ) : (
              <>
                İyi hissettiren
                <br />
                <em>bir atmosfer.</em>
              </>
            )}
          </h2>
        </div>
        <button className="gallery-open" onClick={() => setSelected(0)}>
          {english ? "Explore the gallery" : "Galeriyi keşfedin"}{" "}
          <ArrowUpRight size={17} />
        </button>
      </div>
      <div className="gallery-strip">
        {images.map((image, i) => (
          <button
            className={`gallery-image gallery-image-${i + 1}`}
            key={`${image.label}-${i}`}
            onClick={() => setSelected(i)}
            aria-label={
              english
                ? `Enlarge ${image.label}`
                : `${image.label} görselini büyüt`
            }
          >
            <Image
              width={960}
              height={720}
              unoptimized
              src={image.src}
              alt={image.label}
            />
            <span>
              0{i + 1} <i /> {image.label}
            </span>
          </button>
        ))}
      </div>
      {selected !== null && (
        <div
          className="lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={english ? "Clinic gallery" : "Klinik galerisi"}
          onClick={() => setSelected(null)}
        >
          <button
            className="lightbox-close"
            aria-label={english ? "Close gallery" : "Galeriyi kapat"}
            onClick={() => setSelected(null)}
          >
            <X />
          </button>
          <button
            className="lightbox-nav left"
            aria-label={english ? "Previous image" : "Önceki görsel"}
            onClick={(e) => {
              e.stopPropagation();
              setSelected((selected + images.length - 1) % images.length);
            }}
          >
            <ChevronLeft />
          </button>
          <Image
            width={960}
            height={720}
            unoptimized
            src={images[selected].src}
            alt={images[selected].label}
            onClick={(e) => e.stopPropagation()}
          />
          <p>
            {images[selected].label}{" "}
            <span>
              0{selected + 1} / 0{images.length}
            </span>
          </p>
          <button
            className="lightbox-nav right"
            aria-label={english ? "Next image" : "Sonraki görsel"}
            onClick={(e) => {
              e.stopPropagation();
              setSelected((selected + 1) % images.length);
            }}
          >
            <ChevronRight />
          </button>
        </div>
      )}
    </section>
  );
}

export function ReviewsSection({ reviews }: { reviews: ReviewData[] }) {
  const english = useLang().lang === "en";
  const [index, setIndex] = useState(0);
  const review = reviews[index] ?? reviews[0];
  if (!review) return null;
  return (
    <section className="reviews-section">
      <div className="reviews-inner">
        <div className="reviews-top">
          <Eyebrow light>
            {english ? "PATIENT EXPERIENCES" : "HASTA DENEYİMLERİ"}
          </Eyebrow>
          <span className="review-count">
            0{index + 1} <i /> 0{reviews.length}
          </span>
        </div>
        <div className="review-content">
          <span className="quote-mark">“</span>
          <blockquote>
            {(english && review.contentEn) || review.contentTr}
          </blockquote>
          <div className="review-author">
            <span className="gold-line" />
            <div>
              <strong>{review.patientName}</strong>
              <small>{review.sourceLabel}</small>
            </div>
          </div>
        </div>
        <div className="review-controls">
          <Link href="/reviews">
            {english ? "All reviews" : "Tüm yorumlar"}
          </Link>
          <div>
            <button
              aria-label={english ? "Previous story" : "Önceki yorum"}
              onClick={() =>
                setIndex((index + reviews.length - 1) % reviews.length)
              }
            >
              <ArrowLeft />
            </button>
            <button
              aria-label={english ? "Next story" : "Sonraki yorum"}
              onClick={() => setIndex((index + 1) % reviews.length)}
            >
              <ArrowRight />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

export function FAQSection({ faqs }: { faqs: FAQData[] }) {
  const english = useLang().lang === "en";
  const [open, setOpen] = useState<number | null>(0);
  if (!faqs.length) return null;
  return (
    <section className="section faq-section">
      <div className="faq-intro">
        <Eyebrow>{english ? "GOOD TO KNOW" : "MERAK ETTİKLERİNİZ"}</Eyebrow>
        <h2>
          {english ? (
            <>
              Frequently asked
              <br />
              <em>questions.</em>
            </>
          ) : (
            <>
              Sıkça sorulan
              <br />
              <em>sorular.</em>
            </>
          )}
        </h2>
        <p>
          {english
            ? "Could not find your answer?"
            : "Aradığınız yanıtı bulamadınız mı?"}
        </p>
        <Link href="/contact" className="text-link">
          {english ? "Get in touch" : "Bize ulaşın"} <ArrowRight size={15} />
        </Link>
      </div>
      <div className="faq-list">
        {faqs.map((faq, i) => (
          <div className={`faq-item ${open === i ? "open" : ""}`} key={faq.id}>
            <button
              aria-expanded={open === i}
              onClick={() => setOpen(open === i ? null : i)}
            >
              <span>{(english && faq.questionEn) || faq.questionTr}</span>
              <ChevronDown size={17} />
            </button>
            {open === i && <p>{(english && faq.answerEn) || faq.answerTr}</p>}
          </div>
        ))}
      </div>
    </section>
  );
}

export function ContactCta() {
  const english = useLang().lang === "en";
  return (
    <section className="contact-cta">
      <div className="contact-cta-photo" />
      <div className="contact-cta-content">
        <Eyebrow light>
          {english ? "LET’S TAKE THE FIRST STEP" : "İLK ADIMI BİRLİKTE ATALIM"}
        </Eyebrow>
        <h2>
          {english ? (
            <>
              We are here
              <br />
              <em>for your smile.</em>
            </>
          ) : (
            <>
              Gülüşünüz için
              <br />
              <em>buradayız.</em>
            </>
          )}
        </h2>
        <p>
          {english
            ? "Get in touch to plan a conversation just for you."
            : "Size özel bir görüşme planlamak için bize ulaşın."}
        </p>
        <Link href="/appointment" className="button button-gold">
          {english ? "Plan your visit" : "Randevunuzu planlayın"}{" "}
          <ArrowUpRight size={16} />
        </Link>
      </div>
    </section>
  );
}

export function Footer({ settings }: { settings: SiteSettings }) {
  const { lang, toggleLang } = useLang();
  const english = lang === "en";
  return (
    <footer className="site-footer">
      <div className="footer-main">
        <div className="footer-brand">
          <Brand settings={settings} inverse />
          <p>
            {english ? (
              <>
                Expertise and care,
                <br />
                by your side.
              </>
            ) : (
              <>
                Uzmanlık ve özenle,
                <br />
                gülüşünüzün yanında.
              </>
            )}
          </p>
          {settings.instagram && (
            <a href={settings.instagram} className="social-link">
              Instagram <ArrowUpRight size={14} />
            </a>
          )}
        </div>
        <div className="footer-column">
          <span>{english ? "EXPLORE" : "KEŞFEDİN"}</span>
          <Link href="/about">{english ? "Our clinic" : "Kliniğimiz"}</Link>
          <Link href="/services">
            {english ? "Treatments" : "Tedavilerimiz"}
          </Link>
          <Link href="/specialists">
            {english ? "Our team" : "Hekimlerimiz"}
          </Link>
          <Link href="/reviews">
            {english ? "Patient stories" : "Hasta yorumları"}
          </Link>
        </div>
        <div className="footer-column">
          <span>{english ? "CONTACT" : "İLETİŞİM"}</span>
          <a href={`tel:${settings.phone.replace(/\s/g, "")}`}>
            {settings.phone}
          </a>
          <a href={`mailto:${settings.email}`}>{settings.email}</a>
          <p>
            {english
              ? settings.addressEn || settings.address
              : settings.address}
          </p>
        </div>
        <div className="footer-column">
          <span>{english ? "PATIENTS" : "HASTALAR"}</span>
          <Link href="/faq">{english ? "FAQ" : "Sıkça sorulan sorular"}</Link>
          <Link href="/appointment">
            {english ? "Appointments" : "Randevu işlemleri"}
          </Link>
          <Link href="/contact">
            {english ? "Opening hours" : "Çalışma saatleri"}
          </Link>
        </div>
      </div>
      <div className="footer-bottom">
        <span>
          © {new Date().getFullYear()}{" "}
          {english
            ? settings.clinicNameEn || settings.clinicName
            : settings.clinicName}
          . {english ? "All rights reserved." : "Tüm hakları saklıdır."}
        </span>
        <div>
          <Link href="/contact">{english ? "Contact" : "İletişim"}</Link>
          <button onClick={toggleLang}>
            {english ? "EN / TR" : "TR / EN"}
          </button>
        </div>
        <a
          className="footer-design-credit"
          href="https://www.adakansoftware.com"
        >
          Designed by Adakan Software
        </a>
      </div>
    </footer>
  );
}
