import { AskForm } from "./AskForm";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Ask the Archive",
  description: "Ask a question about the government's UFO files and get an answer that links to the cases and documents it used.",
  alternates: { canonical: "/ask" },
  openGraph: {
    title: "Ask the Archive — UFO Dossier",
    description: "Ask a question about the government's UFO files and get an answer that links to the cases and documents it used.",
    images: [{ url: "/og/ask.png", width: 1200, height: 630, alt: "Ask the Archive — UFO Dossier" }],
  },
  twitter: {
    card: "summary_large_image",
    images: ["/og/ask.png"],
  },
};

export default function AskPage() {
  return (
    <>


      <main className="site-shell py-10 md:py-14">
        <AskForm />
      </main>
    </>
  );
}
