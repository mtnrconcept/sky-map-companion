import type { ReactNode } from "react";
import { PageHeader } from "@/components/AppNav";
import { TERMS_VERSION } from "@/config/site";

export interface LegalSection {
  title: string;
  body: ReactNode;
}

export function LegalPage({
  title,
  subtitle,
  sections,
}: {
  title: string;
  subtitle: string;
  sections: readonly LegalSection[];
}) {
  const version = new Date(`${TERMS_VERSION}T12:00:00Z`).toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return (
    <main className="min-h-[100dvh] bg-background pb-16">
      <PageHeader title={title} subtitle={subtitle} />
      <div className="mx-auto max-w-3xl px-4 pt-6">
        <p className="text-xs text-muted-foreground">Version du {version}</p>
        {sections.map((section) => (
          <section key={section.title} className="mt-8">
            <h2 className="text-lg font-semibold">{section.title}</h2>
            <div className="mt-2 space-y-3 text-sm leading-relaxed text-foreground/85 [&_a]:text-primary [&_a]:underline [&_li]:ml-5 [&_li]:list-disc [&_li]:pl-1">
              {section.body}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
