import Link from "next/link";

/** A pulse on the surface, and its echo below the waterline. */
export const Logo = ({ href = "/" }: { href?: string }) => (
  <Link href={href} className="inline-flex items-center gap-2.5 font-display text-xl font-bold tracking-tight">
    <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
      <rect width="32" height="32" rx="7" fill="#0f3f52" />
      <path d="M4 14h6l3-7 5 13 3-6h7" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8 25h16" stroke="#a9d5dc" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
    PulseLake
  </Link>
);
