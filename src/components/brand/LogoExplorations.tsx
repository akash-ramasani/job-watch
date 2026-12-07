"use client";

import { LOGO_MARKS } from "./logoMarks";

// Logo explorations for JobWatch, in the style of hairline
// (github.com/lucasmarkes/hairline): isometric line figures, one thin stroke,
// white plates, one lit accent. All of them in one place, to pick a final one.
// The files are in public/brand/logos, made by scripts/brand/logos.mjs.

const SMALL = [48, 32, 24, 16];

export default function LogoExplorations() {
  return (
    <section aria-labelledby="logo-explorations" className="font-ramp text-[#0a0a0a]">
      <div className="flex flex-col gap-1 border-b border-[rgba(33,33,33,0.1)] pb-6">
        <p className="text-[10px] uppercase tracking-[0.18px] text-[rgba(10,10,10,0.55)]">Brand · pick one</p>
        <h2 id="logo-explorations" className="text-[28px] font-medium leading-tight tracking-[-0.02em]">
          Logo explorations
        </h2>
        <p className="max-w-2xl text-sm text-[rgba(10,10,10,0.6)]">
          {LOGO_MARKS.length} directions for the JobWatch mark, drawn as isometric hairline figures: one thin stroke at every
          size, white plates that hide what is behind them, and one lit thing in indigo. Every one moves, always: the
          motion is inside the SVG file itself, so it plays anywhere the file is shown. Each shows the mark on light and
          dark, the lockup with the wordmark, and the icon cut for small sizes.
        </p>
      </div>

      <ol className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-[rgba(33,33,33,0.1)] bg-[rgba(33,33,33,0.1)] md:grid-cols-2">
        {LOGO_MARKS.map((m, i) => (
          <li key={m.id} className="flex flex-col gap-5 bg-white p-6">
            <div className="flex items-baseline justify-between gap-4">
              <h3 className="text-base font-medium">
                <span className="mr-2 tabular-nums text-[rgba(10,10,10,0.45)]">{String(i + 1).padStart(2, "0")}</span>
                {m.name}
              </h3>
              <div className="flex gap-3 text-xs">
                <a href={`/brand/logos/${m.id}.svg`} download className="underline-offset-4 hover:underline">Mark SVG</a>
                <a href={`/brand/logos/${m.id}-lockup.svg`} download className="underline-offset-4 hover:underline">Lockup SVG</a>
                <a href={`/brand/logos/${m.id}-dark.svg`} download className="underline-offset-4 hover:underline">Dark SVG</a>
                <a href={`/brand/logos/${m.id}-small.svg`} download className="underline-offset-4 hover:underline">Icon SVG</a>
              </div>
            </div>
            <p className="-mt-3 text-sm text-[rgba(10,10,10,0.6)]">{m.idea}</p>

            <div className="grid grid-cols-2 gap-3">
              <div className="flex aspect-square items-center justify-center rounded-lg border border-[rgba(33,33,33,0.08)] bg-white bg-[radial-gradient(rgba(10,10,10,0.08)_1px,transparent_1px)] [background-size:12px_12px]">
                {/* eslint-disable-next-line @next/next/no-img-element -- the SVG file as it ships */}
                <img src={`/brand/logos/${m.id}.svg`} alt={`${m.name} mark`} className="size-3/4" />
              </div>
              <div className="flex aspect-square items-center justify-center rounded-lg bg-[#0a0a0a]">
                {/* eslint-disable-next-line @next/next/no-img-element -- the SVG file as it ships */}
                <img src={`/brand/logos/${m.id}-dark.svg`} alt={`${m.name} mark on dark`} className="size-3/4" />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[rgba(33,33,33,0.08)] px-4 py-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- the SVG file as it ships */}
              <img src={`/brand/logos/${m.id}-lockup.svg`} alt={`${m.name} lockup`} className="h-12 w-auto" />
              <div className="flex items-end gap-3" aria-label="At small sizes">
                {SMALL.map((s) => (
                  <div key={s} className="flex flex-col items-center gap-1">
                    {/* eslint-disable-next-line @next/next/no-img-element -- the SVG file as it ships */}
                    <img src={`/brand/logos/${m.id}${s <= 32 ? "-small" : ""}.svg`} alt="" width={s} height={s} />
                    <span className="text-[10px] tabular-nums text-[rgba(10,10,10,0.45)]">{s}</span>
                  </div>
                ))}
              </div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
