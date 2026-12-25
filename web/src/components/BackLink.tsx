"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { cameFromThisSite } from "@/lib/visitPath";

export function BackLink({ href }: { href: string }) {
  const router = useRouter();

  return (
    <Link
      href={href}
      className="text-sm text-ink-faint hover:text-ink transition-colors"
      onClick={(event) => {
        if (!cameFromThisSite()) return;
        event.preventDefault();
        router.back();
      }}
    >
      &larr; Back
    </Link>
  );
}
