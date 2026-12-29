import Link from "next/link";
export function Brand() {
  return (
    <Link
      href="/"
      className="flex items-center gap-2 text-xl font-bold tracking-tight"
    >
      <svg
        width="32"
        height="32"
        viewBox="0 0 32 32"
        aria-hidden="true"
        fill="#ff884d"
      >
        <path d="M1 8 16 0 31 8 16 16Z M1 13 16 21 31 13V19L16 27 1 19Z" />
        <path d="M1 23 16 31V27L1 19Z" opacity=".45" />
      </svg>
      DeployForge
    </Link>
  );
}
