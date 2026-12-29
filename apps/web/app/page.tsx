import Link from "next/link";
import {
  ArrowRight,
  GitBranch,
  FolderGit2,
  SlidersHorizontal,
} from "lucide-react";
import { Brand } from "@/components/brand";
import { buttonVariants } from "@/components/ui/button";
function Stack() {
  return (
    <svg aria-hidden="true" viewBox="0 0 520 440" className="stack">
      <defs>
        <linearGradient id="plate" x2=".8" y2="1">
          <stop stopColor="#383639" />
          <stop offset="1" stopColor="#121214" />
        </linearGradient>
        <linearGradient id="edge">
          <stop stopColor="#832d0b" />
          <stop offset=".5" stopColor="#ffad70" />
          <stop offset="1" stopColor="#eb5315" />
        </linearGradient>
        <pattern id="grid" width="44" height="24" patternUnits="userSpaceOnUse">
          <path d="M0 0 44 24M44 0 0 24" stroke="#ffffff" strokeOpacity=".09" />
        </pattern>
      </defs>
      <path
        d="M0 125 520 409M0 409 520 125M0 215 400 433M520 215 120 433"
        stroke="#614030"
        strokeDasharray="4 6"
      />
      {[156, 78, 0].map((y) => (
        <g key={y} transform={"translate(0 " + y + ")"} strokeLinejoin="round">
          <path
            d="M84 134v17l176 96 176-96v-17"
            fill={y === 78 ? "url(#edge)" : "#151517"}
            stroke={y === 78 ? "#ffa36a" : "#545456"}
          />
          <path
            d="M84 134 260 38 436 134 260 230Z"
            fill="url(#plate)"
            stroke={y === 78 ? "#ff8b50" : "#696769"}
          />
          <path d="M84 134 260 38 436 134 260 230Z" fill="url(#grid)" />
          {[0, 1, 2].map((i) => (
            <circle
              key={i}
              cx={111 + i * 10}
              cy={157 + i * 5.45}
              r="2"
              fill="#ffc294"
            />
          ))}
        </g>
      ))}
      <g fill="#ff9156">
        <path d="M192 126 260 89 328 126 260 163Z" />
        <path d="M192 140 260 177 328 140V151L260 188 192 151Z" />
      </g>
    </svg>
  );
}
export default function Landing() {
  return (
    <main className="max-w-6xl mx-auto px-6">
      <header className="flex items-center justify-between h-22 border-b">
        <Brand />
        <Link href="/login" className={buttonVariants({ variant: "outline" })}>
          Log in <ArrowRight />
        </Link>
      </header>
      <section className="grid md:grid-cols-2 items-center py-14 lg:py-24">
        <div>
          <small>PROJECT WORKSPACE</small>
          <h1 className="text-5xl lg:text-7xl font-semibold tracking-[-.055em] leading-[1.05] my-6">
            Your projects,
            <br />
            <span className="text-primary">in one place.</span>
          </h1>
          <p className="text-lg max-w-md">
            Bring your public GitHub repositories together. Choose a branch, set
            your framework and keep project settings organized.
          </p>
          <Link
            className={buttonVariants() + " mt-8 h-12 px-6"}
            href="/register"
          >
            Create workspace <ArrowRight />
          </Link>
        </div>
        <Stack />
      </section>
      <div className="grid sm:grid-cols-3 gap-6 py-8 border-t">
        {[FolderGit2, GitBranch, SlidersHorizontal].map((Icon, i) => (
          <div key={i} className="flex items-center gap-3">
            <Icon className="text-primary" />
            {
              ["Public GitHub import", "Branch selection", "Project settings"][
                i
              ]
            }
          </div>
        ))}
      </div>
    </main>
  );
}
