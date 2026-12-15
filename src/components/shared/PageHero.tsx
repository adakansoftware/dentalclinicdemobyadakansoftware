import type { ReactNode } from "react";

interface Props {
  kicker?: string;
  title: string;
  subtitle?: string;
  children?: ReactNode;
  compact?: boolean;
  minimal?: boolean;
}

export default function PageHero({ kicker, title, subtitle, children }: Props) {
  return (
    <section className="page-intro">
      <div
        className={
          children
            ? "grid w-full gap-8 lg:grid-cols-[1.3fr_1fr] items-center"
            : ""
        }
      >
        <div className="intro-heading">
          <p className="eyebrow eyebrow-light">
            <span />
            {kicker || "Adakan Dental"}
          </p>
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {children && (
          <div className="text-ink-primary lg:justify-self-end w-full max-w-md">
            {children}
          </div>
        )}
      </div>
    </section>
  );
}
